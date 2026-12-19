import { BRAND } from '../config/brand';
import type { PresetMode } from '../types/pipeline';

export interface FaqItem {
  readonly question: string;
  readonly answer: string;
}

export interface ContentSection {
  readonly id: string;
  readonly heading: string;
  readonly summary: string;
  readonly bullets?: readonly string[];
}

export interface SpecRow {
  readonly label: string;
  readonly values: readonly string[];
}

export interface SpecTable {
  readonly id: string;
  readonly caption: string;
  readonly headers: readonly string[];
  readonly rows: readonly SpecRow[];
}

export type RouteKind = 'home' | 'tool' | 'guide';

export interface SeoRoute {
  readonly path: string;
  readonly kind: RouteKind;
  readonly navLabel: string;
  readonly breadcrumbLabel: string;
  readonly title: string;
  readonly description: string;
  readonly eyebrow: string;
  readonly h1: string;
  readonly subheading: string;
  readonly defaultPreset?: PresetMode;
  readonly mediaFocus?: 'video' | 'image' | 'both';
  readonly priority: number;
  readonly changefreq: 'weekly' | 'monthly';
  readonly ogAlt: string;
  readonly highlights: readonly {
    readonly title: string;
    readonly detail: string;
  }[];
  readonly sections: readonly ContentSection[];
  readonly table?: SpecTable;
  readonly faqs: readonly FaqItem[];
  readonly relatedPaths: readonly string[];
}

export const COMPARISON_TABLE: SpecTable = {
  id: 'comparison-table',
  caption:
    'Comparison of blurrify vs cloud video editors and real-time modesty browser extensions',
  headers: [
    'Capability',
    'blurrify (Offline Studio)',
    'Cloud Video Editors (VEED, Kapwing, Flixier)',
    'Browser Extensions (HaramBlur, Porda AI)',
  ],
  rows: [
    {
      label: 'Media Uploads',
      values: [
        '0 bytes uploaded (100% local)',
        'Raw video uploaded to cloud servers',
        'Local in-browser feed filtering',
      ],
    },
    {
      label: 'Pricing & Watermark',
      values: [
        'Free forever, zero signup, zero watermark',
        'Watermarked or paywalled ($12–$30/mo)',
        'Freemium / extension tiers',
      ],
    },
    {
      label: 'Permanent MP4 / WebM Export',
      values: [
        'Yes — H.264 MP4 & VP9 WebM + lossless audio',
        'Yes — cloud re-encode queue',
        'Primarily live web viewing (not a full local editor)',
      ],
    },
    {
      label: 'AI Modesty & Awrah Presets',
      values: [
        '4 presets: Women, NSFW/Awrah (Hair/Arms/Legs/Face), Men, All Faces',
        'Manual masks or generic face blur only',
        'Real-time gaze protection while browsing',
      ],
    },
    {
      label: 'Interactive Review (Zero Re-Scan)',
      values: [
        'Live Gaussian/Pixelate/Black, temporal ±0.3s, per-track overrides',
        'Timeline keyframing required for fixes',
        'Automatic overlay on live webpages',
      ],
    },
    {
      label: 'Offline Airplane Mode Support',
      values: [
        'Yes — installable PWA + SHA-256 cached ONNX weights',
        'No — requires active upload/download',
        'Requires webpages to browse',
      ],
    },
    {
      label: 'Source Code Transparency',
      values: [
        'Open-source MIT application code',
        'Closed-source SaaS',
        'Varies by extension',
      ],
    },
  ],
};

export const BROWSER_SUPPORT_TABLE: SpecTable = {
  id: 'browser-support-table',
  caption: 'Browser runtime support for local WebGPU, WASM, and WebCodecs video export',
  headers: ['Browser', 'Minimum Version', 'Video Export', 'Image Batch', 'ML Acceleration'],
  rows: [
    {
      label: 'Chrome / Edge (Desktop)',
      values: ['113+', 'Full (MP4 H.264 + Disk Stream)', 'Full + .ZIP', 'WebGPU + WASM MT'],
    },
    {
      label: 'Firefox (Desktop)',
      values: ['130+', 'Full (MP4 / WebM VP9)', 'Full + .ZIP', 'WASM MT / WebGPU'],
    },
    {
      label: 'Safari (macOS / iOS)',
      values: ['26+', 'Full (MP4 H.264)', 'Full + .ZIP', 'WebGPU / WASM ST'],
    },
    {
      label: 'Android Chrome',
      values: ['113+', 'Full (720p RAM guardrail)', 'Full + .ZIP', 'WebGPU / WASM MT'],
    },
    {
      label: 'Other Modern Browsers',
      values: ['Current', 'Compatibility Banner if no WebCodecs', 'Full + .ZIP', 'WASM Fallback'],
    },
  ],
};

export const MODEL_MATRIX_TABLE: SpecTable = {
  id: 'model-matrix-table',
  caption: 'Lazy-loaded ONNX model matrix verified via SHA-256 and cached locally',
  headers: ['Preset', 'Standard Tier (Default)', 'High Accuracy Tier (Opt-In)', 'Key Models'],
  rows: [
    {
      label: 'Blur All Faces',
      values: ['~227 KB (YuNet)', '~16 MB (SCRFD-10g)', 'YuNet 2023mar · SCRFD-10g'],
    },
    {
      label: 'Blur NSFW / Awrah Only',
      values: [
        '~39 MB WASM / ~65 MB WebGPU',
        '~126 MB WASM / ~152 MB WebGPU',
        'NudeNet v3 (320n/640m) · SegFormer-B2-Clothes',
      ],
    },
    {
      label: 'Blur Women (Face + Body)',
      values: [
        '~132 MB WASM / ~153 MB WebGPU',
        '~299 MB WASM / ~380 MB WebGPU',
        'RF-DETR-Seg · SCRFD · FairFace ViT · MobileCLIP2',
      ],
    },
    {
      label: 'Blur Men (Face + Body)',
      values: [
        '~132 MB WASM / ~153 MB WebGPU',
        '~299 MB WASM / ~380 MB WebGPU',
        'RF-DETR-Seg · SCRFD · FairFace ViT · MobileCLIP2',
      ],
    },
  ],
};

export const LICENSE_SUMMARY_TABLE: SpecTable = {
  id: 'license-summary-table',
  caption: 'Application code license and upstream ONNX weight license summary',
  headers: ['Component / Model Family', 'Upstream Source', 'License', 'Notes'],
  rows: [
    {
      label: 'blurrify Web App Source',
      values: ['github.com/saifbinyusuf/blurrify', 'MIT', '100% open-source React/TS/WebGL2 app'],
    },
    {
      label: 'YuNet (2023mar)',
      values: ['opencv/face_detection_yunet', 'MIT', '232,589 bytes · Standard face detector'],
    },
    {
      label: 'RF-DETR-Seg (Nano / Medium)',
      values: ['Younicorn/rf-detr-seg-*-ONNX', 'Apache-2.0', 'Full-body person silhouette segmentation'],
    },
    {
      label: 'FairFace ViT Gender',
      values: ['onnx-community/fairface_gender_image_detection-ONNX', 'Apache-2.0', 'Demographically balanced gender classification'],
    },
    {
      label: 'SegFormer-B2-Clothes',
      values: ['Xenova/segformer_b2_clothes', 'MIT', 'Pixel-level Hair, Arms, Legs & Face parsing'],
    },
    {
      label: 'SCRFD (2.5G / 10G)',
      values: ['deepinsight/insightface via RuteNL', 'Research-NC', 'Non-commercial angled/headscarf face detector'],
    },
    {
      label: 'MobileCLIP2 (S0 / S2)',
      values: ['apple/MobileCLIP2 via plhery', 'Research-NC', 'Non-commercial hijab-aware & same-shot Re-ID'],
    },
    {
      label: 'NudeNet v3 (320n / 640m)',
      values: ['notAI-tech/NudeNet', 'AGPL-3.0', 'Localized anatomical / NSFW detection'],
    },
  ],
};

export const SEO_ROUTES: readonly SeoRoute[] = [
  {
    path: '/',
    kind: 'home',
    navLabel: 'Studio',
    breadcrumbLabel: 'Home',
    title: 'blurrify — Free Offline AI Video & Image Blur (Faces, People, Awrah)',
    description:
      'Blur faces, women, men, or awrah in videos and photos 100% locally in your browser. Free, zero-signup, zero-watermark, zero uploads, works offline via WebGPU.',
    eyebrow: 'Zero-Signup · Zero Watermark · Free Forever',
    h1: 'Blur faces, people, or awrah locally in your browser.',
    subheading:
      'Drop a video or image batch to scan and export permanently blurred files on your own hardware. Zero bytes ever leave your device.',
    defaultPreset: 'women',
    mediaFocus: 'both',
    priority: 1.0,
    changefreq: 'weekly',
    ogAlt:
      'blurrify offline AI video and image privacy and modesty blur studio showing local zero-upload WebGPU processing',
    highlights: [
      {
        title: '1. Drop Video or Photo Batch',
        detail:
          'Load MP4, WebM, or MOV videos—or batches of JPG, PNG, and WebP photos—directly into browser memory without uploading a single byte.',
      },
      {
        title: '2. Local Two-Pass AI Scan & Live Review',
        detail:
          'WebGPU / WASM ONNX models detect silhouettes, faces, or awrah with scene-cut-aware temporal tracking. Switch Gaussian, Pixelate, Solid Black, or per-track overrides instantaneously with zero re-scanning.',
      },
      {
        title: '3. Export Clean MP4, WebM, or .ZIP',
        detail:
          'WebCodecs + Mediabunny composite and encode locally with lossless original audio passthrough, optional Mute/720p guardrails, direct-to-disk streaming, and zero watermarks.',
      },
    ],
    sections: [
      {
        id: 'what-is-blurrify',
        heading: 'What is blurrify and how does it blur videos without uploading them?',
        summary:
          'blurrify is a free, open-source, 100% client-side AI video and image privacy and modesty blurring studio that runs entirely inside your browser. Every step—demuxing, decoding, ONNX inference, ByteTrack-lite tracking, WebGL2 blur compositing, and H.264/VP9 encoding—executes on your own GPU or CPU with zero server compute and zero media leaving your device.',
        bullets: [
          'Zero uploads & verifiable offline mode: after caching your chosen preset models once, turn on Airplane Mode and convert videos with 0 network bytes transferred.',
          'Four purpose-built presets: Blur Women (Face + Body), Blur NSFW / Awrah Only, Blur Men (Face + Body), and Blur All Faces (~227 KB YuNet default).',
          'Instant Interactive Review Studio: adjust blur style, intensity, mask dilation padding, ±0.3s temporal padding, Balanced vs Strict strictness, SegFormer clothing layers, and per-track Auto/Blur/Unblur overrides with zero re-scanning.',
          'Export guardrails built for long clips: lossless original audio passthrough, Mute/Strip Audio, 720p downscale toggle, and Chromium StreamTarget direct-to-disk streaming.',
        ],
      },
      {
        id: 'verify-zero-upload-privacy',
        heading: 'How can you verify that zero bytes leave your device?',
        summary:
          'Unlike cloud video redaction apps that ask you to trust a privacy policy, blurrify lets you prove zero-upload operation directly in your browser. Pre-download your preset weights in the Models drawer, switch your browser or OS offline, reload the PWA, and export a full video with zero network activity.',
        bullets: [
          'Open Models in the header and download a preset (every ONNX file is verified against its exact SHA-256 digest via crypto.subtle.digest before caching in CacheStorage).',
          'Enable Offline Mode in DevTools Network tab or turn on device Airplane Mode.',
          'Reload blurrify: the header switches to Offline Mode, served locally from the Workbox Service Worker with Cross-Origin Isolation intact.',
          'Scan and export a video or photo batch and confirm 0 network bytes transferred.',
        ],
      },
    ],
    table: COMPARISON_TABLE,
    faqs: [
      {
        question: 'Does blurrify upload my videos or photos to any server?',
        answer:
          'No. Zero media bytes ever leave your device. Decoding, ONNX AI inference, tracking, WebGL2 blurring, and MP4/WebM encoding all run locally inside browser Web Workers on your own hardware.',
      },
      {
        question: 'Is blurrify completely free and without watermarks?',
        answer:
          'Yes. blurrify is 100% free with no account signup, no usage caps, no watermarks, and MIT-licensed open-source application code.',
      },
      {
        question: 'How is blurrify different from HaramBlur or cloud editors like VEED and Kapwing?',
        answer:
          'Browser extensions like HaramBlur focus primarily on real-time blurring while you browse websites, while cloud editors like VEED or Kapwing require uploading raw footage and paying for unwatermarked automated tracking. blurrify is a dedicated offline studio for permanently exporting clean blurred MP4/WebM videos and photo batches locally with interactive per-track control.',
      },
      {
        question: 'Can blurrify blur women, men, or specific awrah regions automatically?',
        answer:
          'Yes. blurrify includes dedicated presets for Blur Women (Face + Body), Blur Men (Face + Body), Blur NSFW / Awrah Only (localized NudeNet detections plus pixel-accurate SegFormer Hair, Arms, Legs, and Face toggles), and Blur All Faces.',
      },
      {
        question: 'Why does blurrify prevent brief unblurred flashes when someone enters the frame?',
        answer:
          'Pass 1 runs motion-adaptive tracking with scene-cut detection and applies scene-cut-clamped temporal lead/lag padding (±0.3s by default) plus isotropic mask dilation, covering subjects smoothly on frame 1 without bleeding blur across hard cuts.',
      },
      {
        question: 'Does blurrify keep the original audio quality in exported videos?',
        answer:
          'Yes. By default blurrify passes through the original audio stream losslessly when exporting MP4 (or transcodes cleanly to Opus for WebM fallback), and also provides a one-click Mute / Strip Audio option.',
      },
      {
        question: 'Which video and image formats are supported?',
        answer:
          'blurrify accepts MP4, WebM, and MOV videos (exported as H.264 MP4 or VP9 WebM) and batches of JPG, PNG, and WebP images (exported individually or bundled into a locally generated .zip archive).',
      },
      {
        question: 'Which browsers support local WebGPU and video export?',
        answer:
          'Full local video export works in Chrome or Edge 113+, Firefox 130+, Safari 26+, and Android Chrome 113+. Image batch blurring works across all modern browsers via WebGPU or WebAssembly fallback.',
      },
      {
        question: 'Can I install blurrify and run it completely offline?',
        answer:
          'Yes. blurrify is an installable Progressive Web App (PWA). Use the Models drawer to pre-download preset weights once, and the entire studio works offline in Airplane Mode.',
      },
    ],
    relatedPaths: [
      '/blur-women-in-video',
      '/blur-awrah-nsfw-video',
      '/blur-faces-in-video',
      '/blur-men-in-video',
      '/blur-faces-in-photos',
      '/compare',
      '/offline-private-video-blur',
      '/how-it-works',
    ],
  },
  {
    path: '/blur-faces-in-video',
    kind: 'tool',
    navLabel: 'Blur Faces',
    breadcrumbLabel: 'Blur Faces in Video',
    title: 'Blur Faces in Video Online Free — Offline AI, No Watermark | blurrify',
    description:
      'Automatically track and blur moving faces in MP4, WebM, or MOV videos 100% locally in your browser. ~227 KB AI model, zero uploads, zero watermark, GDPR-friendly.',
    eyebrow: 'Blur All Faces Preset · ~227 KB Local Model · Zero Watermark',
    h1: 'Automatically blur moving faces in video — 100% locally.',
    subheading:
      'Anonymize street interviews, dashcams, classrooms, or bystanders in MP4, WebM, and MOV clips directly on your GPU/CPU with zero cloud uploads and instant per-face overrides.',
    defaultPreset: 'all_faces',
    mediaFocus: 'video',
    priority: 0.95,
    changefreq: 'weekly',
    ogAlt:
      'blurrify automatic offline face blurring in video with zero uploads and per-face Review Studio controls',
    highlights: [
      {
        title: 'Ultra-Lightweight ~227 KB Face Detector',
        detail:
          'Standard tier downloads OpenCV Zoo YuNet (~227 KB) once for near-instant startup; opt into High Accuracy (SCRFD-10g, ~16 MB) for crowded or distant street footage.',
      },
      {
        title: 'Unblur Specific Speakers Without Re-Scanning',
        detail:
          'Keep the interviewer or presenter sharp while blurring every bystander: toggle Auto, Blur, or Unblur per persistent face track live in Review Studio.',
      },
      {
        title: 'GDPR & Journalism-Grade Zero Uploads',
        detail:
          'Unredacted source footage never touches third-party cloud storage—ideal for legal evidence, medical clips, workplace training, and citizen journalism.',
      },
    ],
    sections: [
      {
        id: 'how-local-face-blur-works',
        heading: 'How does blurrify track and blur moving faces in a video?',
        summary:
          'blurrify uses a two-pass browser pipeline: Pass 1 decodes your clip via WebCodecs, detects faces across motion-adaptive frames using YuNet or SCRFD-10g, links them into persistent tracks via ByteTrack-lite Hungarian/GIoU matching, and clamps temporal padding at scene cuts. Pass 2 composites WebGL2 Gaussian, Pixelate, or Solid Black blurs and exports a clean MP4 or WebM with original audio.',
        bullets: [
          'Zero frame-1 face leaks: ±0.3s temporal lead/lag padding anticipates faces entering or turning while clamping cleanly at hard scene cuts.',
          'Anti-ghosting union envelopes prevent rectangular edge jitter during rapid head motion.',
          'Switch between Gaussian Blur, Pixelate, and Solid Black plus intensity and mask padding sliders instantaneously before exporting.',
        ],
      },
      {
        id: 'standard-vs-high-faces',
        heading: 'Should I choose Standard (YuNet) or High Accuracy (SCRFD-10g)?',
        summary:
          'Use Standard tier (YuNet, ~227 KB) for crisp close-up or medium-shot interviews where fast scanning matters most. Switch to High Accuracy tier (SCRFD-10g, ~16 MB) for wide-angle crowds, small distant faces, angled profiles, or low-light dashcam footage.',
      },
    ],
    table: {
      id: 'face-blur-tiers-table',
      caption: 'Face blurring preset models and recommended footage types',
      headers: ['Quality Tier', 'ONNX Model', 'One-Time Download', 'Best Use Cases'],
      rows: [
        {
          label: 'Standard (Default)',
          values: ['YuNet 2023mar (MIT)', '~227 KB', 'Vlogs, interviews, indoor clips, mobile browsers'],
        },
        {
          label: 'High Accuracy (Opt-In)',
          values: ['SCRFD-10g (Research-NC)', '~16 MB', 'Crowded streets, distant faces, angled profiles, dashcams'],
        },
      ],
    },
    faqs: [
      {
        question: 'Can I blur everyone in a street interview except the main speaker?',
        answer:
          'Yes. After Pass 1 scans your video, open Interactive Review Studio and set the main speaker’s persistent track override to Unblur while keeping all bystanders on Auto or Blur—no re-scanning required.',
      },
      {
        question: 'Is there a video length or file size limit for blurring faces?',
        answer:
          'blurrify imposes no artificial upload caps or paywalls because everything runs on your device. For large exports (>500 MiB estimated), Chromium browsers support StreamTarget direct-to-disk streaming plus an optional 720p downscale guardrail to keep RAM flat.',
      },
      {
        question: 'Does local face blurring preserve original audio?',
        answer:
          'Yes. Original audio is passed through losslessly in MP4 exports by default, or you can toggle Mute / Strip Audio to anonymize voices as well.',
      },
      {
        question: 'Is blurrify suitable for GDPR or HIPAA-sensitive video redaction?',
        answer:
          'Because 0 bytes of source or exported video leave your machine and the PWA operates completely offline once cached, raw personally identifiable footage is never exposed to third-party cloud servers.',
      },
    ],
    relatedPaths: [
      '/blur-faces-in-photos',
      '/blur-women-in-video',
      '/offline-private-video-blur',
      '/compare',
    ],
  },
  {
    path: '/blur-women-in-video',
    kind: 'tool',
    navLabel: 'Blur Women',
    breadcrumbLabel: 'Blur Women in Video',
    title: 'Automatically Blur Women in Video Offline — Free Local AI | blurrify',
    description:
      'Automatically blur women (face + full body silhouette) in MP4, WebM, or MOV videos and photos 100% locally in your browser. Hijab-aware AI, zero uploads, zero watermark.',
    eyebrow: 'Blur Women (Face + Body) Preset · Full Silhouette · Hijab-Aware AI',
    h1: 'Automatically blur women in videos and photos — offline & free.',
    subheading:
      'Full-body silhouette segmentation paired with angled face detection, balanced gender voting, and hijab-aware MobileCLIP2 track consensus—running 100% on your own device.',
    defaultPreset: 'women',
    mediaFocus: 'both',
    priority: 0.95,
    changefreq: 'weekly',
    ogAlt:
      'blurrify automatic offline female face and full-body silhouette blurring studio with hijab-aware AI',
    highlights: [
      {
        title: 'True Full-Body Silhouette Masking',
        detail:
          'Uses RF-DETR-Seg person segmentation rather than crude rectangles, hugging natural movement cleanly with smooth opaque WebGL2 blur interiors.',
      },
      {
        title: 'Hijab-Aware & Bidirectional Track Consensus',
        detail:
          'Combines SCRFD face landmarks, FairFace ViT classification, and MobileCLIP2 upper-body Re-ID so subjects remain accurately tracked even when turned away or wearing headwear.',
      },
      {
        title: 'Balanced vs Strict (Modesty-First) Modes',
        detail:
          'Switch between Balanced (blur confirmed female tracks) and Strict (also blur ambiguous or back-turned person tracks) instantaneously in Review Studio.',
      },
    ],
    sections: [
      {
        id: 'how-blur-women-pipeline-works',
        heading: 'How does blurrify detect and blur women accurately across an entire clip?',
        summary:
          'Single-frame face classifiers fail whenever someone turns sideways, wears a headscarf, or walks away from the camera. blurrify solves this with a two-pass dual-stream architecture: RF-DETR-Seg extracts full-body silhouettes, SCRFD + FairFace ViT vote across every visible frame of a track, and Phase 1B MobileCLIP2 reconciles headscarves and same-shot identities before Pass 2 renders the final video.',
        bullets: [
          'Bidirectional confidence-weighted voting: if a person’s face is clear at second 4, that track consensus propagates backwards to frame 1 and forwards across the whole shot.',
          'Scene-cut clamping prevents identity bleed across abrupt camera cuts.',
          'Instant per-track overrides let you flip any individual track between Auto, Blur, and Unblur without re-running AI inference.',
        ],
      },
      {
        id: 'balanced-vs-strict-women',
        heading: 'When should I use Balanced vs Strict (Modesty-First) mode?',
        summary:
          'Balanced mode blurs only person tracks whose bidirectional consensus confirms a female subject, minimizing false blurs on male speakers. Strict (Modesty-First) mode also blurs person tracks whose face never became clearly visible (such as distant background walkers or back-turned silhouettes), prioritizing modesty over precision.',
      },
    ],
    table: {
      id: 'women-preset-models-table',
      caption: 'Blur Women preset ONNX pipeline across Standard and High Accuracy tiers',
      headers: ['Stage', 'Standard Tier (~132–153 MB)', 'High Accuracy Tier (~299–380 MB)', 'Role'],
      rows: [
        {
          label: '1. Silhouette Segmentation',
          values: ['RF-DETR-Seg Nano (Q8/FP16)', 'RF-DETR-Seg Medium (FP16)', 'Pixel-accurate person body masks'],
        },
        {
          label: '2. Face Detection',
          values: ['SCRFD-2.5G (5-pt)', 'SCRFD-10G (5-pt)', 'Angled & headscarf-capable face alignment'],
        },
        {
          label: '3. Gender Voting',
          values: ['FairFace ViT (Q4 / Q4F16)', 'FairFace ViT (Q8 / FP16)', 'Demographically balanced track consensus'],
        },
        {
          label: '4. Modesty & Re-ID',
          values: ['MobileCLIP2-S0', 'MobileCLIP2-S2', 'Hijab-aware disambiguation & same-shot linking'],
        },
      ],
    },
    faqs: [
      {
        question: 'Does blurrify work for creators editing Islamic, dawah, or family-safe clips?',
        answer:
          'Yes. blurrify exports permanent H.264 MP4 or VP9 WebM files with zero watermarks and lossless audio passthrough, making it ready for YouTube, podcast clips, lectures, and private family archives without uploading footage online.',
      },
      {
        question: 'What if a woman wears a hijab or only appears from behind?',
        answer:
          'SCRFD handles angled and framed faces, MobileCLIP2 provides hijab-aware upper-body disambiguation and same-shot Re-ID, and switching to Strict (Modesty-First) automatically covers person tracks whose face remained hidden.',
      },
      {
        question: 'Can I switch from Gaussian Blur to Solid Black or Pixelate after scanning?',
        answer:
          'Yes. In Interactive Review Studio you can toggle Gaussian, Pixelate, or Solid Black, adjust mask padding and temporal padding, and toggle Strict vs Balanced with zero re-scanning.',
      },
      {
        question: 'Can I use this preset offline after downloading the models once?',
        answer:
          'Yes. All four models download once into browser CacheStorage with SHA-256 verification and persist offline until you choose to clear them in the Models drawer.',
      },
    ],
    relatedPaths: [
      '/blur-awrah-nsfw-video',
      '/blur-men-in-video',
      '/compare',
      '/offline-private-video-blur',
    ],
  },
  {
    path: '/blur-awrah-nsfw-video',
    kind: 'tool',
    navLabel: 'Blur Awrah / NSFW',
    breadcrumbLabel: 'Blur Awrah & NSFW',
    title: 'Blur Awrah & NSFW in Video Offline — Hair, Arms, Legs & Body AI | blurrify',
    description:
      'Automatically blur NSFW or awrah regions (hair, arms, legs, face, exposed body parts) in videos and images 100% locally in your browser. Zero uploads, zero signup.',
    eyebrow: 'Blur NSFW / Awrah Only Preset · NudeNet v3 + SegFormer-B2-Clothes',
    h1: 'Blur NSFW or awrah regions in video and photos — zero uploads.',
    subheading:
      'Combine localized NudeNet v3 anatomical detection with pixel-accurate SegFormer semantic masks for Hair, Arms, Legs, and Faces—all processed strictly on your device.',
    defaultPreset: 'nsfw_awrah',
    mediaFocus: 'both',
    priority: 0.95,
    changefreq: 'weekly',
    ogAlt:
      'blurrify local AI NSFW and awrah video blurring with toggleable SegFormer Hair, Arms, Legs, and Face masks',
    highlights: [
      {
        title: 'Toggle Hair, Arms, Legs & Face Live',
        detail:
          'SegFormer-B2-Clothes parses clothing and body regions at the pixel level so you can toggle Hair, Arms, Legs, and Face layers instantaneously with zero re-scanning.',
      },
      {
        title: 'Localized NudeNet v3 Detection',
        detail:
          'Masks exposed anatomical regions cleanly instead of blurring the entire screen, preserving surrounding context in educational, news, or entertainment clips.',
      },
      {
        title: 'Zero-Upload Peace of Mind for Sensitive Clips',
        detail:
          'Sensitive or immodest videos never pass through an external API, cloud bucket, or human moderation queue—every pixel stays strictly inside local memory.',
      },
    ],
    sections: [
      {
        id: 'how-awrah-nsfw-blur-works',
        heading: 'How does the Blur NSFW / Awrah Only preset work locally?',
        summary:
          'blurrify pairs two complementary local ONNX models in one scan: NudeNet v3 detects localized exposed/NSFW bounding regions, while SegFormer-B2-Clothes generates pixel-accurate semantic masks for Hair, Arms, Legs, and Faces. Because every layer is stored during Pass 1, you can toggle individual awrah layers and confidence thresholds live in Review Studio without waiting for another scan.',
        bullets: [
          'Standard tier (~39 MB WASM / ~65 MB WebGPU): NudeNet-320n + SegFormer-B2-Clothes.',
          'High Accuracy tier (~126 MB WASM / ~152 MB WebGPU): NudeNet-640m + SegFormer-B2-Clothes for smaller or fast-moving subjects.',
          'Works on both videos (MP4/WebM/MOV) and image batches (JPG/PNG/WebP → .ZIP).',
        ],
      },
      {
        id: 'why-local-nsfw-redaction',
        heading: 'Why use an offline client-side tool for NSFW or awrah redaction?',
        summary:
          'Uploading sensitive footage to cloud redaction tools risks server logs, third-party storage retention, or automated account flags. Running NudeNet and SegFormer directly on your own WebGPU/WASM runtime guarantees zero network transfer, instant verification in Airplane Mode, and complete ownership of input and output files.',
      },
    ],
    table: {
      id: 'awrah-layers-table',
      caption: 'Toggleable semantic and anatomical layers in Blur NSFW / Awrah Only mode',
      headers: ['Layer / Detector', 'Model Engine', 'Live Toggle Without Re-Scan', 'Primary Purpose'],
      rows: [
        {
          label: 'Exposed / NSFW Regions',
          values: ['NudeNet v3 (320n / 640m)', 'Threshold & extra classes live', 'Localized censorship of exposed anatomy'],
        },
        {
          label: 'Hair Mask',
          values: ['SegFormer-B2-Clothes', 'Instant checkbox toggle', 'Pixel-level hair coverage for modesty'],
        },
        {
          label: 'Arms & Legs Masks',
          values: ['SegFormer-B2-Clothes', 'Instant checkbox toggle', 'Localized limb coverage without blurring whole scene'],
        },
        {
          label: 'Face Layer',
          values: ['SegFormer-B2-Clothes / NudeNet', 'Instant checkbox toggle', 'Optional face masking alongside awrah regions'],
        },
      ],
    },
    faqs: [
      {
        question: 'Can I blur only hair, arms, and legs without blurring the entire person?',
        answer:
          'Yes. The Blur NSFW / Awrah Only preset uses SegFormer-B2-Clothes to isolate Hair, Arms, Legs, and Face pixels independently, and you can toggle each layer on or off live in Review Studio.',
      },
      {
        question: 'Does any image or frame get sent to a cloud moderation API?',
        answer:
          'Never. Both NudeNet v3 and SegFormer-B2-Clothes execute locally in a browser Web Worker using ONNX Runtime WebGPU or WASM.',
      },
      {
        question: 'Can I also adjust sensitivity or override a false detection?',
        answer:
          'Yes. Open Advanced Tuning in Review Studio or Image Batch Studio to adjust the Confidence Threshold, enable additional modesty classes, or override individual regions between Auto, Blur, and Unblur.',
      },
      {
        question: 'Does it work on both videos and batches of photos?',
        answer:
          'Yes. Drop a single MP4/WebM/MOV video or drop multiple JPG/PNG/WebP images to blur and export individually or as a local .zip file.',
      },
    ],
    relatedPaths: [
      '/blur-women-in-video',
      '/blur-men-in-video',
      '/offline-private-video-blur',
      '/compare',
    ],
  },
  {
    path: '/blur-men-in-video',
    kind: 'tool',
    navLabel: 'Blur Men',
    breadcrumbLabel: 'Blur Men in Video',
    title: 'Automatically Blur Men in Video & Photos Offline — Free AI | blurrify',
    description:
      'Automatically detect and blur men (face + full-body silhouette) in videos and images 100% locally in your browser. Zero uploads, zero watermarks, works offline.',
    eyebrow: 'Blur Men (Face + Body) Preset · Full Silhouette · Temporal Tracking',
    h1: 'Automatically blur men in videos and photos — 100% locally.',
    subheading:
      'Mask male faces and full-body silhouettes across videos and image batches using two-pass local AI tracking, instant Review Studio overrides, and zero server uploads.',
    defaultPreset: 'men',
    mediaFocus: 'both',
    priority: 0.85,
    changefreq: 'monthly',
    ogAlt:
      'blurrify automatic offline male face and full-body silhouette blurring tool running in the browser',
    highlights: [
      {
        title: 'Consistent Silhouette Tracking Across Shots',
        detail:
          'RF-DETR-Seg silhouettes combined with SCRFD + FairFace ViT voting and MobileCLIP2 Re-ID keep male tracks consistently covered across movement.',
      },
      {
        title: 'Balanced or Strict Ambiguous-Track Handling',
        detail:
          'Blur only confirmed male tracks in Balanced mode, or switch to Strict to cover ambiguous/back-turned subjects automatically.',
      },
      {
        title: 'Clean MP4, WebM & Batch Photo Export',
        detail:
          'Keep original lossless audio (or mute audio), choose Gaussian/Pixelate/Solid Black, and export directly on your own hardware.',
      },
    ],
    sections: [
      {
        id: 'how-blur-men-works',
        heading: 'How does the Blur Men (Face + Body) preset work?',
        summary:
          'The Blur Men preset uses the exact same two-pass silhouette segmentation and bidirectional gender-consensus tracking pipeline as Blur Women, configured to target male tracks. Because gender consensus aggregates confidence across every frame of a shot, subjects remain covered cleanly even when turning away or walking past obstacles.',
        bullets: [
          'Works offline after caching Standard (~132–153 MB) or High Accuracy (~299–380 MB) models once.',
          'Interactive Review Studio supports frame-accurate scrubbing, scene-cut jumps, and one-click per-track Auto/Blur/Unblur overrides.',
          'Ideal for sisters-only event recordings, modesty-compliant video clips, and privacy-safe social sharing.',
        ],
      },
    ],
    faqs: [
      {
        question: 'Can I keep women visible while blurring men in a video?',
        answer:
          'Yes. Select the Blur Men (Face + Body) preset in Balanced mode so confirmed male tracks are blurred while confirmed female tracks remain unblurred, with manual overrides available per track in Review Studio.',
      },
      {
        question: 'Does Blur Men work on photos as well as videos?',
        answer:
          'Yes. Drop one or more JPG, PNG, or WebP images to blur male subjects locally and export individual files or a single .zip archive.',
      },
      {
        question: 'Are any files uploaded when using Blur Men?',
        answer:
          'No. All detection, segmentation, and rendering happen locally inside your browser with zero network transfers.',
      },
    ],
    relatedPaths: [
      '/blur-women-in-video',
      '/blur-awrah-nsfw-video',
      '/blur-faces-in-video',
      '/blur-faces-in-photos',
    ],
  },
  {
    path: '/blur-faces-in-photos',
    kind: 'tool',
    navLabel: 'Blur Photos',
    breadcrumbLabel: 'Blur Faces & People in Photos',
    title: 'Batch Blur Faces, People & Awrah in Photos Offline — Free .ZIP | blurrify',
    description:
      'Automatically blur faces, women, men, or awrah across batches of JPG, PNG, and WebP photos 100% locally in your browser. Zero uploads, instant preview, .ZIP export.',
    eyebrow: 'Image Batch Studio · JPG / PNG / WebP · Client-Side .ZIP Export',
    h1: 'Batch blur faces, people, or awrah in photos — 100% offline.',
    subheading:
      'Drop one image or dozens of photos at once to detect and blur locally with live style controls, before/after compare, per-region overrides, and one-click .ZIP download.',
    defaultPreset: 'all_faces',
    mediaFocus: 'image',
    priority: 0.9,
    changefreq: 'weekly',
    ogAlt:
      'blurrify offline batch photo blurring studio for JPG, PNG, and WebP with local ZIP export',
    highlights: [
      {
        title: 'Multi-Image Batch Queue & Local .ZIP',
        detail:
          'Drop dozens of JPG, PNG, or WebP photos together, review every detection individually, and export all blurred photos in a client-generated .zip via fflate.',
      },
      {
        title: 'Works on Every Modern Browser',
        detail:
          'Image Batch Studio requires no WebCodecs support—it runs locally on desktop and mobile browsers via WebGPU or WebAssembly fallback.',
      },
      {
        title: 'Instant Compare & Per-Region Overrides',
        detail:
          'Hold Compare Original, tweak Gaussian/Pixelate/Solid Black intensity and mask padding, toggle SegFormer Hair/Arms/Legs layers, or unblur any single person.',
      },
    ],
    sections: [
      {
        id: 'photo-batch-workflow',
        heading: 'How do I batch blur faces or people in photos without uploading them?',
        summary:
          'Drop any number of JPG, PNG, or WebP photos onto blurrify, choose your preset (Blur All Faces, Blur Women, Blur Men, or Blur NSFW / Awrah Only), and click Scan & Blur Images. Every photo is processed inside a local Web Worker and rendered with WebGL2 (or Canvas 2D fallback) so you can inspect and download individual images or a single .zip archive with zero uploads.',
        bullets: [
          'Live blur controls update instantaneously without re-running the AI detector.',
          'Supports 1-Click Auto-Convert if you want to skip manual review and trigger immediate download.',
          'Works completely offline in Airplane Mode once your chosen preset model is cached.',
        ],
      },
    ],
    faqs: [
      {
        question: 'How many photos can I blur in a single batch?',
        answer:
          'There is no server cap or daily quota—you can drop entire event folders or photo batches limited only by your device memory, and export all outputs in one client-side .zip file.',
      },
      {
        question: 'Does batch photo blurring work on phones and older browsers?',
        answer:
          'Yes. Unlike video encoding which needs WebCodecs, Image Batch Studio runs cleanly across desktop and mobile browsers using WebGPU or WebAssembly.',
      },
      {
        question: 'Can I blur only certain faces or people in a group photo?',
        answer:
          'Yes. Click any detected region in the Image Blur Studio panel to switch it between Auto, Blur, and Unblur before downloading.',
      },
    ],
    relatedPaths: [
      '/blur-faces-in-video',
      '/blur-women-in-video',
      '/blur-awrah-nsfw-video',
      '/offline-private-video-blur',
    ],
  },
  {
    path: '/offline-private-video-blur',
    kind: 'guide',
    navLabel: 'Offline & Privacy',
    breadcrumbLabel: 'Offline Private Video Blur',
    title: 'How to Blur Videos Completely Offline (Zero-Upload Proof) | blurrify',
    description:
      'Step-by-step guide to verifying 100% offline, zero-upload AI video and image blurring in Airplane Mode using SHA-256 verified ONNX weights and local WebGPU.',
    eyebrow: 'Verifiable Local Architecture · Zero Server Compute',
    h1: 'Verifiable 100% offline video & photo blurring — zero bytes uploaded.',
    subheading:
      'Don’t take a privacy policy on faith. Follow this 5-step Airplane Mode test to verify that blurrify scans, tracks, blurs, and exports videos with 0 bytes leaving your machine.',
    priority: 0.85,
    changefreq: 'monthly',
    ogAlt:
      'blurrify offline verification guide proving zero network transfers while blurring video in Airplane Mode',
    highlights: [
      {
        title: 'SHA-256 Model Integrity',
        detail:
          'Every lazily fetched ONNX weight is hashed client-side with crypto.subtle.digest against public/models-manifest.json before saving into CacheStorage.',
      },
      {
        title: 'Workbox Offline PWA Shell',
        detail:
          'App scripts, workers, and ONNX runtime binaries persist locally so the app reloads cleanly without internet connectivity.',
      },
      {
        title: 'Strict Cross-Origin Isolation',
        detail:
          'Deployed with COOP: same-origin and COEP: credentialless to unlock multi-threaded SharedArrayBuffer WASM and WebGPU performance safely.',
      },
    ],
    sections: [
      {
        id: 'airplane-mode-test',
        heading: 'How to prove blurrify uploads zero bytes in 5 steps',
        summary:
          'You can independently verify blurrify’s zero-upload guarantee in under two minutes using your browser’s Network inspector or your device’s Airplane Mode.',
        bullets: [
          'Step 1: Open blurrify over HTTPS and click Models in the top header.',
          'Step 2: Download the model(s) for your desired preset—or click Pre-Download All for Offline Use. This caches both verified ONNX weights and the active ONNX Runtime WASM pair.',
          'Step 3: Open DevTools → Network → enable Offline (or disconnect Wi-Fi / enable Airplane Mode).',
          'Step 4: Reload the page. Confirm the header badge changes to Offline Mode and the full workspace loads from local cache.',
          'Step 5: Drop a test image and MP4 video, scan, preview, and export. Confirm 0 network bytes transferred and a valid local download.',
        ],
      },
      {
        id: 'why-zero-upload-matters',
        heading: 'Why local WebGPU/WebCodecs processing beats cloud redaction',
        summary:
          'Cloud video blurring requires uploading full unblurred source files—often hundreds of megabytes of private family video, legal footage, or sensitive clips—over the internet to third-party servers. Local processing eliminates upload wait times, removes recurring cloud GPU costs (keeping blurrify free forever without watermarks), and ensures raw media never leaves your RAM or disk.',
      },
    ],
    table: BROWSER_SUPPORT_TABLE,
    faqs: [
      {
        question: 'Why does blurrify make network requests the first time I pick a preset?',
        answer:
          'To keep the initial page fast and under Cloudflare Pages’ file cap, ONNX AI weights are not bundled in the app shell. On first use of a preset, your browser downloads only the required public ONNX file(s) from Hugging Face Hub, verifies their SHA-256 digest, and caches them locally. Your photos and videos are never sent anywhere.',
      },
      {
        question: 'Can I clear cached AI models from my device at any time?',
        answer:
          'Yes. Click Models in the header to inspect cached storage usage, remove individual models, or clear the entire blurrify-models-v1 CacheStorage bucket in one click.',
      },
      {
        question: 'Does blurrify track filenames, file sizes, or user accounts?',
        answer:
          'No. There are no user accounts, cookies, or login walls. Optional cookieless analytics are disabled by default and strictly strip filenames, paths, hashes, thumbnails, and exact file sizes.',
      },
    ],
    relatedPaths: [
      '/how-it-works',
      '/privacy-and-licenses',
      '/blur-faces-in-video',
      '/blur-women-in-video',
    ],
  },
  {
    path: '/compare',
    kind: 'guide',
    navLabel: 'Compare',
    breadcrumbLabel: 'Compare Video Blur Tools',
    title: 'blurrify vs HaramBlur, VEED, Kapwing & Online Face Blur Tools | blurrify',
    description:
      'Objective feature comparison of blurrify vs cloud video editors (VEED, Kapwing, Flixier), online redactors, and real-time modesty extensions (HaramBlur, Porda AI).',
    eyebrow: 'Objective Tool Comparison · Privacy, Price & Workflow',
    h1: 'blurrify vs cloud video editors & real-time modesty extensions.',
    subheading:
      'Choose the right tool for your workflow: compare local zero-upload video conversion, cloud SaaS editors, and live browser extensions side by side.',
    priority: 0.85,
    changefreq: 'monthly',
    ogAlt:
      'Comparison table of blurrify offline AI video blur studio vs cloud editors and real-time modesty browser extensions',
    highlights: [
      {
        title: 'Best for Permanent Local Video/Photo Export',
        detail:
          'Use blurrify when you have an MP4/WebM/MOV file or photo folder and need a permanent, watermark-free blurred export without uploading raw footage.',
      },
      {
        title: 'Complementary to Live Browsing Extensions',
        detail:
          'Extensions like HaramBlur or Porda AI shine while scrolling social feeds in real time; blurrify shines when preparing, editing, and exporting clean files offline.',
      },
      {
        title: 'Zero Monthly Subscription vs Cloud SaaS',
        detail:
          'Cloud editors like VEED, Kapwing, and Flixier charge recurring subscriptions to remove watermarks or unlock automated tracking—blurrify runs free on your own GPU.',
      },
    ],
    sections: [
      {
        id: 'when-to-choose-blurrify',
        heading: 'When should you choose blurrify vs HaramBlur or a cloud video editor?',
        summary:
          'Choose blurrify when you need to permanently blur faces, women, men, or awrah in local video files or image batches with zero cloud uploads, zero watermarks, and interactive per-track review. Choose a live browser extension like HaramBlur or Porda AI if your goal is filtering websites and social feeds automatically while browsing. Choose a full NLE or cloud suite like VEED/Kapwing only if you need multi-track timelines, captions, and stock media beyond automated blurring.',
        bullets: [
          'Modesty creators & podcast clippers: blurrify exports clean H.264 MP4s with lossless audio and hijab-aware female/awrah presets—no manual keyframes.',
          'Journalists & privacy-first teams: 0 bytes uploaded and Airplane Mode operation eliminate third-party data retention risk.',
          'Batch photo anonymization: drop dozens of photos and download a local .zip in seconds.',
        ],
      },
    ],
    table: COMPARISON_TABLE,
    faqs: [
      {
        question: 'Is blurrify a browser extension like HaramBlur?',
        answer:
          'No. blurrify is a standalone web app and installable offline PWA studio designed to scan, review, and permanently export blurred video files (MP4/WebM) and photo batches (.zip). It complements real-time browsing extensions rather than replacing live web page filtering.',
      },
      {
        question: 'Why doesn’t blurrify charge a subscription or add watermarks?',
        answer:
          'Cloud video editors pay for server GPUs, egress bandwidth, and storage for every uploaded file. Because blurrify executes all AI inference and video encoding on your own browser hardware, server compute cost is $0.',
      },
      {
        question: 'How does blurrify compare to general local face-blur tools like Blurify.me or DataBlur?',
        answer:
          'While general client-side tools focus primarily on manual screen masking or generic face boxes, blurrify combines four specialized local AI presets—including full-body RF-DETR-Seg silhouettes, FairFace + hijab-aware MobileCLIP2 track consensus, and toggleable SegFormer Hair/Arms/Legs/Face awrah masks—paired with a two-pass Review Studio.',
      },
    ],
    relatedPaths: [
      '/blur-women-in-video',
      '/blur-faces-in-video',
      '/blur-awrah-nsfw-video',
      '/how-it-works',
    ],
  },
  {
    path: '/how-it-works',
    kind: 'guide',
    navLabel: 'How It Works',
    breadcrumbLabel: 'Architecture & AI Models',
    title: 'How blurrify Works — WebGPU ONNX, WebCodecs, Mediabunny & WebGL2 | blurrify',
    description:
      'Deep technical breakdown of blurrify’s two-pass client-side video blurring pipeline: WebGPU/WASM ONNX models, ByteTrack-lite tracking, WebCodecs, Mediabunny, and WebGL2.',
    eyebrow: 'Technical Architecture · Two-Pass Client-Side ML Pipeline',
    h1: 'How blurrify runs two-pass AI video blurring inside a browser tab.',
    subheading:
      'A transparent look at the Web Workers, 16 SHA-256 verified ONNX models, temporal tracking, WebGL2 shaders, and memory guardrails powering blurrify at $0 server compute.',
    priority: 0.8,
    changefreq: 'monthly',
    ogAlt:
      'blurrify client-side WebGPU ONNX WebCodecs and WebGL2 video blurring architecture diagram and model table',
    highlights: [
      {
        title: 'Dual Worker Architecture',
        detail:
          'ml.worker.ts runs ONNX Runtime WebGPU/WASM inference while video.worker.ts streams WebCodecs frames via Mediabunny over a direct MessageChannel—keeping the React UI responsive.',
      },
      {
        title: 'Phase 1A + 1B Memory Discipline',
        detail:
          'Frame-loop detectors unload cleanly before Phase 1B MobileCLIP2 Re-ID runs, and every decoded VideoFrame closes strictly inside try/finally blocks.',
      },
      {
        title: 'WebGL2 Anti-Ghosting Compositor',
        detail:
          'OffscreenCanvas separable Gaussian, Pixelate, and Solid Black shaders use isotropic 8-direction mask dilation and smoothstep(0.16, 0.44, m) opaque interiors.',
      },
    ],
    sections: [
      {
        id: 'two-pass-pipeline',
        heading: 'Why does blurrify use a two-pass architecture instead of single-pass blurring?',
        summary:
          'Single-pass video filters can only see the current frame, causing flicker whenever a face turns briefly away or a person enters mid-frame. blurrify’s Pass 1 builds complete persistent tracks with 16×16 luminance histogram + spatial MAD scene-cut detection, bidirectional gender voting, and ±0.3s temporal lead/lag padding—so Review Studio updates instantaneously and Pass 2 renders smooth, flash-free blurs.',
        bullets: [
          'Motion-adaptive sampling: scans at 4–12 fps (Standard) or 6–16 fps (High) and interpolates masks cleanly across every exported frame.',
          'WebCodecs codec ladder: avc1.640028 → avc1.4d0028 → avc1.42001f (MP4 H.264) → vp09.00.10.08 (WebM VP9) with automatic -1px even-dimension parity.',
          'Direct-to-disk streaming: exports estimated above 500 MiB can stream directly through Chromium File System Access StreamTarget to avoid RAM spikes.',
        ],
      },
      {
        id: 'hardware-acceleration',
        heading: 'How does blurrify select WebGPU vs Multi-Threaded WASM?',
        summary:
          'On startup, blurrify probes WebGPU adapter capabilities (including shader-f16), Cross-Origin Isolation (SharedArrayBuffer), WASM SIMD, WebCodecs encode/decode ladders, and OffscreenCanvas WebGL2. WebGPU-capable browsers automatically select native FP16/Q4F16 weights where supported, falling back transparently to Q8/Q4 multi-threaded or single-threaded WASM if WebGPU is unavailable.',
      },
    ],
    table: MODEL_MATRIX_TABLE,
    faqs: [
      {
        question: 'Are the ONNX AI models bundled inside the website download?',
        answer:
          'No. The app shell stays tiny and fast. Each preset lazily downloads only its needed ONNX weights from Hugging Face Hub on first use, verifies SHA-256 digests locally, and caches them in browser CacheStorage.',
      },
      {
        question: 'Why does changing blur style or track overrides take zero seconds?',
        answer:
          'Pass 1 stores lightweight per-frame track polygons/masks and SegFormer semantic layers in memory. Review Studio composites live preview frames over requestVideoFrameCallback in WebGL2 without re-running any neural network.',
      },
      {
        question: 'Can I inspect my browser’s exact WebGPU and codec capabilities?',
        answer:
          'Yes. Click the capability badge in the top header (or Runtime Diagnostics in the footer) to view live WebGPU, COOP/COEP, SharedArrayBuffer, WASM SIMD, and WebCodecs codec ladder diagnostics.',
      },
    ],
    relatedPaths: [
      '/offline-private-video-blur',
      '/privacy-and-licenses',
      '/compare',
      '/blur-women-in-video',
    ],
  },
  {
    path: '/privacy-and-licenses',
    kind: 'guide',
    navLabel: 'Privacy & Licenses',
    breadcrumbLabel: 'Privacy & Model Licenses',
    title: 'Privacy Policy, Zero-Upload Guarantee & Open-Source Model Licenses | blurrify',
    description:
      'Transparent privacy policy and complete license registry for blurrify (MIT app code) and all 16 SHA-256 verified upstream ONNX models (MIT, Apache-2.0, AGPL-3.0, Research-NC).',
    eyebrow: 'Transparency & Compliance · MIT Application Source',
    h1: 'Privacy guarantee & verified open-source model licenses.',
    subheading:
      'blurrify processes 100% of user media locally with zero server storage, MIT-licensed application code, and transparent attribution for all 16 lazily fetched ONNX models.',
    priority: 0.7,
    changefreq: 'monthly',
    ogAlt:
      'blurrify privacy policy, zero-upload data guarantee, and verified 16-model ONNX open-source license registry',
    highlights: [
      {
        title: 'Zero Media Collection',
        detail:
          'Your videos, images, extracted frames, detections, and exports exist solely in local browser memory or your own chosen disk file.',
      },
      {
        title: 'MIT Open-Source App Code',
        detail:
          'Inspect every line of the React UI, Web Workers, WebGL2 shaders, and privacy sanitizer directly on GitHub.',
      },
      {
        title: 'Explicit Non-Commercial Weight Notice',
        detail:
          'blurrify is strictly non-commercial and documents exact MIT, Apache-2.0, AGPL-3.0, and Research-NC licenses for every upstream weight.',
      },
    ],
    sections: [
      {
        id: 'privacy-policy',
        heading: 'What data does blurrify collect?',
        summary:
          'blurrify does not require accounts, sets no tracking cookies, and never transmits user videos, photos, filenames, hashes, thumbnails, or exact file sizes to any server. All media processing happens locally in browser memory, and cached AI models stay inside your own browser CacheStorage.',
        bullets: [
          'Optional cookieless analytics are completely disabled by default unless explicitly configured at deployment time, automatically respect Do Not Track (DNT) and offline state, and enforce a runtime allowlist stripping any path, URL, or PII-like string.',
          'Network requests occur solely to load the static app shell from Cloudflare Pages and (on first use of a preset) to fetch public read-only ONNX weights from Hugging Face Hub.',
        ],
      },
      {
        id: 'licensing-compliance',
        heading: 'Application source code vs upstream ONNX weight licenses',
        summary:
          'The blurrify application source code is MIT-licensed. No .onnx model weights are bundled in the repository or deployment bundle; instead, models load dynamically from public Hugging Face repositories with exact SHA-256 verification. Because the registry includes Research-NC (SCRFD, MobileCLIP2) and AGPL-3.0 (NudeNet v3) weights, blurrify is strictly non-commercial—commercial forks must replace non-commercial weights or comply with upstream terms.',
      },
    ],
    table: LICENSE_SUMMARY_TABLE,
    faqs: [
      {
        question: 'Where can I audit the full source code and SHA-256 model digests?',
        answer:
          'The complete application source, public/models-manifest.json, and MODEL_LICENSES.md with all 16 SHA-256 digests are publicly inspectable in the GitHub repository (github.com/saifbinyusuf/blurrify) and inside the in-app Models drawer.',
      },
      {
        question: 'Can I self-host blurrify on my own server or intranet?',
        answer:
          'Yes. blurrify is a 100% static build with zero backend dependencies. Serve dist/ over HTTPS with Cross-Origin-Opener-Policy: same-origin and Cross-Origin-Embedder-Policy: credentialless headers.',
      },
    ],
    relatedPaths: [
      '/offline-private-video-blur',
      '/how-it-works',
      '/compare',
      '/',
    ],
  },
];

export function normalizePathname(pathname: string): string {
  const withoutQuery = pathname.split(/[?#]/)[0] ?? '/';
  if (!withoutQuery || withoutQuery === '/') return '/';
  const collapsed = withoutQuery.replace(/\/+/g, '/').replace(/\/+$/, '');
  return collapsed.startsWith('/') ? collapsed : `/${collapsed}`;
}

export function findSeoRoute(pathname: string): SeoRoute {
  const normalized = normalizePathname(pathname);
  return (
    SEO_ROUTES.find((route) => route.path === normalized) ?? SEO_ROUTES[0]
  );
}

export function isKnownSeoRoute(pathname: string): boolean {
  const normalized = normalizePathname(pathname);
  return SEO_ROUTES.some((route) => route.path === normalized);
}

export function toAbsoluteUrl(path: string, siteUrl: string = BRAND.siteUrl): string {
  const base = siteUrl.replace(/\/+$/, '');
  const normalized = normalizePathname(path);
  return normalized === '/' ? `${base}/` : `${base}${normalized}`;
}

export function getToolRoutes(): readonly SeoRoute[] {
  return SEO_ROUTES.filter((route) => route.kind === 'tool');
}

export function getGuideRoutes(): readonly SeoRoute[] {
  return SEO_ROUTES.filter((route) => route.kind === 'guide');
}
