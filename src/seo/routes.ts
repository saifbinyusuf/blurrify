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
        'Yes — MP4 & WebM with original audio',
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
      label: 'Preview & Adjust',
      values: [
        'Instant style switching and per-person overrides',
        'Timeline keyframing required for fixes',
        'Automatic overlay on live webpages',
      ],
    },
    {
      label: 'Offline Airplane Mode Support',
      values: [
        'Yes — works offline once saved',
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
      'Blur faces, women, men, or awrah in videos and photos privately in your browser. Free, no signup, no watermark, nothing uploaded, and works offline.',
    eyebrow: 'Free · No Signup · No Watermark',
    h1: 'Blur faces, people, or awrah right in your browser.',
    subheading:
      'Drop a video or photos to blur them privately on your own device. Nothing is ever uploaded.',
    defaultPreset: 'women',
    mediaFocus: 'both',
    priority: 1.0,
    changefreq: 'weekly',
    ogAlt:
      'blurrify private offline video and image blur app for faces, women, men, and awrah with zero uploads',
    highlights: [
      {
        title: '1. Drop a video or photos',
        detail:
          'Add an MP4, WebM, or MOV video — or a batch of JPG, PNG, or WebP photos — right from your device.',
      },
      {
        title: '2. Choose what to blur',
        detail:
          'Pick Women, Men, NSFW / Awrah, or All Faces, plus your blur style and audio preference.',
      },
      {
        title: '3. Preview and download',
        detail:
          'Review every blur, tweak individual people or areas if needed, and save clean files with no watermark.',
      },
    ],
    sections: [],
    faqs: [
      {
        question: 'Does blurrify upload my videos or photos?',
        answer:
          'No. Everything runs privately inside your browser on your own device. Your videos and photos never leave your phone or computer.',
      },
      {
        question: 'Is blurrify free and without watermarks?',
        answer:
          'Yes. It is completely free to use with no account signup, no usage limits, and no watermarks on your saved videos or photos.',
      },
      {
        question: 'What can blurrify blur automatically?',
        answer:
          'Choose from four presets: Blur Women (faces and bodies), Blur Men (faces and bodies), Blur NSFW / Awrah (exposed areas plus optional hair, arms, legs, and faces), or Blur All Faces.',
      },
      {
        question: 'Does it keep the original audio in videos?',
        answer:
          'Yes. Original audio is kept by default, and you can switch to Mute Audio with one click if you prefer a silent export.',
      },
      {
        question: 'Which formats are supported, and does it work offline?',
        answer:
          'You can blur MP4, WebM, and MOV videos as well as JPG, PNG, and WebP photos (individually or as a .ZIP). Once your chosen preset downloads on first use, you can even blur files offline.',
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
      '/privacy-and-licenses',
    ],
  },
  {
    path: '/blur-faces-in-video',
    kind: 'tool',
    navLabel: 'Blur Faces',
    breadcrumbLabel: 'Blur Faces in Video',
    title: 'Blur Faces in Video Online Free — Offline, No Watermark | blurrify',
    description:
      'Automatically blur moving faces in MP4, WebM, or MOV videos privately in your browser. Free, no uploads, no watermark, and easy per-face adjustments.',
    eyebrow: 'Blur All Faces · Private · No Watermark',
    h1: 'Automatically blur moving faces in video — right in your browser.',
    subheading:
      'Protect privacy in street interviews, dashcam clips, classrooms, or crowd footage directly on your device with zero uploads and simple per-face controls.',
    defaultPreset: 'all_faces',
    mediaFocus: 'video',
    priority: 0.95,
    changefreq: 'weekly',
    ogAlt:
      'blurrify automatic offline face blurring in video with zero uploads and simple per-face controls',
    highlights: [
      {
        title: 'Fast & Private on Your Device',
        detail:
          'No waiting for cloud uploads or server queues. Standard accuracy is fast for everyday clips, and High handles crowds and distant faces.',
      },
      {
        title: 'Keep Speakers Clear, Blur Bystanders',
        detail:
          'After scanning, toggle any individual face between Auto, Blur, and Unblur right in the preview without starting over.',
      },
      {
        title: 'Clean, Watermark-Free Exports',
        detail:
          'Save permanent MP4 or WebM videos with original audio preserved — or mute audio in one click for full anonymity.',
      },
    ],
    sections: [
      {
        id: 'how-local-face-blur-works',
        heading: 'How to blur moving faces in a video',
        summary:
          'Drop an MP4, WebM, or MOV clip, pick Blur All Faces, and click Blur Video. Once scanned, preview your clip, switch between Soft Blur, Pixelate, or Solid Black, unblur anyone who should stay visible, and export your clean video privately.',
        bullets: [
          'Works smoothly even when faces enter the frame suddenly or turn sideways.',
          'Choose Standard accuracy for quick everyday videos or High for busy street scenes and distant faces.',
          'Nothing is ever uploaded — ideal for journalism, education, workplace clips, and personal videos.',
        ],
      },
    ],
    faqs: [
      {
        question: 'Can I blur everyone except the main speaker?',
        answer:
          'Yes. In the preview screen, find the speaker under Detected Faces and set them to Unblur while everyone else stays blurred.',
      },
      {
        question: 'Is there a video length or file size limit?',
        answer:
          'There are no upload caps or paywalls because processing happens on your device. For very large videos, you can export in 720p or save directly to a file to keep memory usage low.',
      },
      {
        question: 'Does blurring faces keep the original audio?',
        answer:
          'Yes. Original audio is kept by default, or you can toggle Mute Audio before exporting.',
      },
      {
        question: 'Do my videos get uploaded anywhere?',
        answer:
          'No. Your original and blurred videos stay strictly on your own device.',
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
    title: 'Automatically Blur Women in Video Offline — Free & Private | blurrify',
    description:
      'Automatically blur women (face and full body) in MP4, WebM, or MOV videos and photos privately in your browser. Zero uploads, no watermark, works offline.',
    eyebrow: 'Blur Women · Face + Body · Free & Private',
    h1: 'Automatically blur women in videos and photos — offline & free.',
    subheading:
      'Cover women’s faces and full bodies automatically across videos and photo batches — privately on your own device with zero uploads.',
    defaultPreset: 'women',
    mediaFocus: 'both',
    priority: 0.95,
    changefreq: 'weekly',
    ogAlt:
      'blurrify private offline tool to blur women in videos and photos with face and body coverage',
    highlights: [
      {
        title: 'Natural Full-Body Coverage',
        detail:
          'Follows the shape of each person smoothly as they move instead of stamping rigid rectangles across the screen.',
      },
      {
        title: 'Balanced or Strict Mode',
        detail:
          'Use Balanced to blur confirmed matches only, or Strict to also cover people when the view is unclear or turned away.',
      },
      {
        title: 'Easy Per-Person Adjustments',
        detail:
          'Switch between Soft Blur, Pixelate, and Solid Black, or flip any person between Auto, Blur, and Unblur before saving.',
      },
    ],
    sections: [
      {
        id: 'how-blur-women-pipeline-works',
        heading: 'How automatic blurring for women works',
        summary:
          'Simply drop your video or photos, pick Blur Women, and start the scan. Each person is followed across the clip so coverage stays consistent even when they turn away, wear headwear, or move through the scene. Review the preview, make any quick tweaks, and download.',
        bullets: [
          'Keeps coverage steady from start to finish without flickering when someone turns sideways.',
          'Switch between Balanced and Strict settings instantly in the preview screen.',
          'No uploads, no watermarks, and original audio is kept unless you choose to mute it.',
        ],
      },
    ],
    faqs: [
      {
        question: 'Is this good for podcasts, lectures, and family-safe videos?',
        answer:
          'Yes. You get clean, watermark-free MP4 or WebM videos with original audio intact, ready to share privately or publish online.',
      },
      {
        question: 'What if someone is wearing a hijab or only seen from behind?',
        answer:
          'blurrify is designed to handle headscarves and angled views, and Strict mode also blurs anyone whose face isn’t clearly visible.',
      },
      {
        question: 'Can I change the blur style after scanning?',
        answer:
          'Yes. Switch between Soft Blur, Pixelate, and Solid Black, adjust strength and size, or toggle Strictness right in the preview.',
      },
      {
        question: 'Can I use it offline after the first time?',
        answer:
          'Yes. Once the Blur Women preset finishes its one-time setup download, you can use it offline without uploading anything.',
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
    title: 'Blur Awrah & NSFW in Video Offline — Hair, Arms, Legs & Body | blurrify',
    description:
      'Automatically blur NSFW or awrah areas (hair, arms, legs, faces, and exposed regions) in videos and photos privately in your browser. Zero uploads.',
    eyebrow: 'Blur NSFW / Awrah · Private · No Watermark',
    h1: 'Blur NSFW or awrah areas in video and photos — zero uploads.',
    subheading:
      'Automatically cover exposed areas, plus optional hair, arms, legs, and faces — processed strictly on your own device with zero uploads.',
    defaultPreset: 'nsfw_awrah',
    mediaFocus: 'both',
    priority: 0.95,
    changefreq: 'weekly',
    ogAlt:
      'blurrify private offline NSFW and awrah video blurring with optional hair, arms, legs, and face coverage',
    highlights: [
      {
        title: 'Choose Exactly What to Cover',
        detail:
          'Turn Hair, Arms, Legs, and Faces on or off directly in the preview without needing to scan your video or photo again.',
      },
      {
        title: 'Targeted Area Blurring',
        detail:
          'Covers only the selected areas instead of blurring the entire frame, keeping the rest of your video clear and watchable.',
      },
      {
        title: 'Private by Design',
        detail:
          'Sensitive footage never touches an external server, cloud account, or third-party moderation queue.',
      },
    ],
    sections: [
      {
        id: 'how-awrah-nsfw-blur-works',
        heading: 'How to blur awrah or NSFW areas privately',
        summary:
          'Drop a video or photos, choose Blur NSFW / Awrah, and start the scan. On the preview screen, check which extra areas you want covered (Hair, Arms, Legs, or Faces), adjust blur strength and style, unblur any false positives, and download your finished file.',
        bullets: [
          'Pick Soft Blur, Pixelate, or Solid Black and adjust sensitivity under Fine-tune.',
          'Works for both single videos (MP4, WebM, MOV) and photo batches (JPG, PNG, WebP to .ZIP).',
          'Completely private: zero files or frames are ever sent over the internet.',
        ],
      },
    ],
    faqs: [
      {
        question: 'Can I blur only hair, arms, and legs without blurring everything?',
        answer:
          'Yes. Check only the areas you want under Also Blur in the preview screen and the blur updates immediately.',
      },
      {
        question: 'Are any photos or video frames sent to a cloud service?',
        answer:
          'Never. Every photo and video frame is processed strictly on your own device inside your browser.',
      },
      {
        question: 'Can I fix a missed area or remove a false blur?',
        answer:
          'Yes. Adjust Detection Sensitivity under Fine-tune, or set any detected area directly to Blur or Unblur.',
      },
      {
        question: 'Does this work on both videos and photos?',
        answer:
          'Yes. Drop one video file or a batch of JPG, PNG, or WebP photos and export them privately.',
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
    title: 'Automatically Blur Men in Video & Photos Offline — Free | blurrify',
    description:
      'Automatically blur men (face and full body) in videos and photos privately in your browser. Zero uploads, zero watermarks, and works offline.',
    eyebrow: 'Blur Men · Face + Body · Free & Private',
    h1: 'Automatically blur men in videos and photos — right in your browser.',
    subheading:
      'Cover men’s faces and full bodies automatically across videos and photo batches — privately on your own device with simple preview adjustments.',
    defaultPreset: 'men',
    mediaFocus: 'both',
    priority: 0.85,
    changefreq: 'monthly',
    ogAlt:
      'blurrify private offline tool to blur men in videos and photos right in the browser',
    highlights: [
      {
        title: 'Smooth Full-Body Coverage',
        detail:
          'Follows each person naturally as they move across the frame, keeping coverage steady from start to finish.',
      },
      {
        title: 'Balanced or Strict Mode',
        detail:
          'Blur confirmed male matches only in Balanced mode, or switch to Strict to also cover anyone unclear or turned away.',
      },
      {
        title: 'Clean Video & Photo Exports',
        detail:
          'Choose Soft Blur, Pixelate, or Solid Black, keep or mute audio, and save watermark-free files locally.',
      },
    ],
    sections: [
      {
        id: 'how-blur-men-works',
        heading: 'How to blur men in videos and photos',
        summary:
          'Drop a video or photos, choose Blur Men, and click start. Review every detected person in the preview screen, switch any individual between Auto, Blur, and Unblur, and export cleanly with no uploads or watermarks.',
        bullets: [
          'Great for sisters-only events, modesty-focused edits, and private family sharing.',
          'Adjust blur style, strength, and Strictness live without re-scanning.',
          'Works offline after your preset finishes its one-time setup download.',
        ],
      },
    ],
    faqs: [
      {
        question: 'Can I keep women visible while blurring men?',
        answer:
          'Yes. Use the Blur Men preset in Balanced mode so matched men are blurred, and override any individual person manually in the preview if needed.',
      },
      {
        question: 'Does Blur Men work on photos too?',
        answer:
          'Yes. Drop one or more JPG, PNG, or WebP photos to blur and download them individually or together as a .ZIP.',
      },
      {
        question: 'Are any files uploaded when using Blur Men?',
        answer:
          'No. Everything runs privately on your own device with zero uploads.',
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
    title: 'Batch Blur Faces, People & Awrah in Photos Offline — .ZIP | blurrify',
    description:
      'Automatically blur faces, women, men, or awrah across batches of JPG, PNG, and WebP photos privately in your browser. Zero uploads, instant preview, .ZIP export.',
    eyebrow: 'Batch Photo Blur · JPG / PNG / WebP · .ZIP Download',
    h1: 'Batch blur faces, people, or awrah in photos — 100% offline.',
    subheading:
      'Drop one photo or dozens at once to blur privately with instant before/after preview, per-person adjustments, and one-click .ZIP download.',
    defaultPreset: 'all_faces',
    mediaFocus: 'image',
    priority: 0.9,
    changefreq: 'weekly',
    ogAlt:
      'blurrify offline batch photo blurring tool for JPG, PNG, and WebP with local ZIP export',
    highlights: [
      {
        title: 'Blur Dozens of Photos at Once',
        detail:
          'Drop a full batch of JPG, PNG, or WebP photos, review each image in one place, and download everything together in a single .ZIP file.',
      },
      {
        title: 'Works on Phones & Computers',
        detail:
          'Photo blurring runs privately on almost every modern desktop and mobile browser with no app install required.',
      },
      {
        title: 'Instant Before & After Preview',
        detail:
          'Compare the original image, change blur style and strength, toggle Hair/Arms/Legs coverage, or unblur any single person instantly.',
      },
    ],
    sections: [
      {
        id: 'photo-batch-workflow',
        heading: 'How to batch blur photos without uploading them',
        summary:
          'Drop any number of JPG, PNG, or WebP photos onto blurrify, choose what you want to blur (All Faces, Women, Men, or NSFW / Awrah), and click Blur Photos. Preview every photo, make quick adjustments, and download individual images or one .ZIP archive — all privately on your device.',
        bullets: [
          'Change Soft Blur, Pixelate, or Solid Black settings immediately without waiting for another scan.',
          'Turn on Auto-download when done to skip the preview and save automatically.',
          'No signup, no watermarks, and works offline once set up.',
        ],
      },
    ],
    faqs: [
      {
        question: 'How many photos can I blur at once?',
        answer:
          'There is no daily quota or account limit — you can blur as many photos as your device memory comfortably handles and export them all in one .ZIP file.',
      },
      {
        question: 'Does photo blurring work on mobile phones?',
        answer:
          'Yes. Photo blurring works cleanly on modern mobile and desktop browsers without requiring video editing support.',
      },
      {
        question: 'Can I keep certain faces clear in a group photo?',
        answer:
          'Yes. Select any detected person or face in the sidebar and switch them between Auto, Blur, and Unblur before saving.',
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
