import type { LoadedMediaFile, MediaKind } from '../types/pipeline';

const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov']);
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);

const VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);
const IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export const ACCEPT_MEDIA_STRING =
  '.mp4,.webm,.mov,.jpg,.jpeg,.png,.webp,video/mp4,video/webm,video/quicktime,image/jpeg,image/png,image/webp';

export const ACCEPT_IMAGE_STRING =
  '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp';

function getExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return '';
  return name.slice(idx + 1).toLowerCase();
}

export function classifyFile(file: Pick<File, 'name' | 'type'>): MediaKind | null {
  const mime = file.type.toLowerCase().trim();
  if (VIDEO_MIME_TYPES.has(mime)) return 'video';
  if (IMAGE_MIME_TYPES.has(mime)) return 'image';

  const ext = getExtension(file.name);
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  return null;
}

export type DropValidationResult =
  | { ok: true; kind: MediaKind }
  | {
      ok: false;
      errorCode: 'empty' | 'unsupported' | 'mixed_media' | 'multiple_videos';
      rejectedNames: string[];
    };

export function validateDroppedFiles(
  files: readonly Pick<File, 'name' | 'type'>[],
): DropValidationResult {
  if (files.length === 0) {
    return { ok: false, errorCode: 'empty', rejectedNames: [] };
  }

  const rejectedNames: string[] = [];
  const kinds: MediaKind[] = [];

  for (const f of files) {
    const k = classifyFile(f);
    if (!k) {
      rejectedNames.push(f.name || 'unknown');
    } else {
      kinds.push(k);
    }
  }

  if (rejectedNames.length > 0) {
    return { ok: false, errorCode: 'unsupported', rejectedNames };
  }

  const hasVideo = kinds.includes('video');
  const hasImage = kinds.includes('image');

  if (hasVideo && hasImage) {
    return { ok: false, errorCode: 'mixed_media', rejectedNames: [] };
  }

  if (hasVideo && kinds.length > 1) {
    return { ok: false, errorCode: 'multiple_videos', rejectedNames: [] };
  }

  return { ok: true, kind: hasVideo ? 'video' : 'image' };
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.round(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function makeMediaId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `media-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

async function probeImageDimensions(
  objectUrl: string,
): Promise<{ width: number | null; height: number | null }> {
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => {
      img.onload = null;
      img.onerror = null;
      resolve({ width: null, height: null });
    }, 3500);

    img.onload = () => {
      clearTimeout(timer);
      resolve({
        width: img.naturalWidth || null,
        height: img.naturalHeight || null,
      });
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve({ width: null, height: null });
    };
    img.src = objectUrl;
  });
}

async function probeVideoMetadata(objectUrl: string): Promise<{
  width: number | null;
  height: number | null;
  durationSec: number | null;
}> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;

    const cleanup = () => {
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
    };

    const timer = setTimeout(() => {
      cleanup();
      resolve({ width: null, height: null, durationSec: null });
    }, 5000);

    video.onloadedmetadata = () => {
      clearTimeout(timer);
      const result = {
        width: video.videoWidth || null,
        height: video.videoHeight || null,
        durationSec:
          Number.isFinite(video.duration) && video.duration > 0
            ? video.duration
            : null,
      };
      cleanup();
      resolve(result);
    };
    video.onerror = () => {
      clearTimeout(timer);
      cleanup();
      resolve({ width: null, height: null, durationSec: null });
    };
    video.src = objectUrl;
  });
}

export async function extractMediaMetadata(
  file: File,
  kind: MediaKind,
): Promise<LoadedMediaFile> {
  const objectUrl = URL.createObjectURL(file);

  if (kind === 'image') {
    const dims = await probeImageDimensions(objectUrl);
    return {
      id: makeMediaId(),
      file,
      kind,
      name: file.name,
      sizeBytes: file.size,
      mimeType: file.type || 'image/png',
      objectUrl,
      width: dims.width,
      height: dims.height,
      durationSec: null,
    };
  }

  const meta = await probeVideoMetadata(objectUrl);
  return {
    id: makeMediaId(),
    file,
    kind,
    name: file.name,
    sizeBytes: file.size,
    mimeType: file.type || 'video/mp4',
    objectUrl,
    width: meta.width,
    height: meta.height,
    durationSec: meta.durationSec,
  };
}

/**
 * Generates an in-memory 1280x720 sample PNG offline with zero network requests.
 */
export async function createLocalSampleImageFile(): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  const bg = ctx.createLinearGradient(0, 0, 1280, 720);
  bg.addColorStop(0, '#0f172a');
  bg.addColorStop(0.55, '#13263a');
  bg.addColorStop(1, '#0b1220');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1280, 720);

  // Subtle ambient studio rings
  ctx.strokeStyle = 'rgba(45, 212, 191, 0.16)';
  ctx.lineWidth = 2;
  for (const r of [140, 240, 340]) {
    ctx.beginPath();
    ctx.arc(380, 370, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Stylized portrait silhouette card on the left
  ctx.fillStyle = 'rgba(30, 41, 59, 0.85)';
  ctx.beginPath();
  ctx.roundRect(210, 145, 340, 450, 28);
  ctx.fill();
  ctx.strokeStyle = 'rgba(45, 212, 191, 0.45)';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Head + shoulders silhouette
  ctx.fillStyle = '#94a3b8';
  ctx.beginPath();
  ctx.arc(380, 290, 62, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(275, 372, 210, 185, [90, 90, 24, 24]);
  ctx.fill();

  // Frosted privacy band badge over silhouette
  ctx.fillStyle = 'rgba(20, 184, 166, 0.25)';
  ctx.beginPath();
  ctx.roundRect(298, 260, 164, 58, 14);
  ctx.fill();
  ctx.strokeStyle = '#5eead4';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Right-side studio specimen metadata
  ctx.fillStyle = '#2dd4bf';
  ctx.font = '600 22px system-ui, -apple-system, sans-serif';
  ctx.fillText('LOCAL SAMPLE MEDIA', 630, 245);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 44px system-ui, -apple-system, sans-serif';
  ctx.fillText('blurrify Studio Check', 630, 308);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '400 24px system-ui, -apple-system, sans-serif';
  ctx.fillText('1280 × 720 · Generated 100% locally in-memory', 630, 360);
  ctx.fillText('Zero bytes uploaded · Ready for local ML inference', 630, 400);

  // Sample status pills
  const pills = ['OFFLINE READY', 'ZERO UPLOAD', 'WEBP / PNG / MP4'];
  let px = 630;
  for (const label of pills) {
    ctx.font = '600 16px system-ui, -apple-system, sans-serif';
    const w = ctx.measureText(label).width + 32;
    ctx.fillStyle = 'rgba(45, 212, 191, 0.14)';
    ctx.beginPath();
    ctx.roundRect(px, 455, w, 38, 19);
    ctx.fill();
    ctx.fillStyle = '#99f6e4';
    ctx.fillText(label, px + 16, 480);
    px += w + 12;
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Failed to encode sample PNG'));
    }, 'image/png');
  });

  return new File([blob], 'blurrify-sample-studio.png', { type: 'image/png' });
}

/**
 * Loads the real detectable anime sample video (/sample-demo.mp4) when video is
 * supported, falling back to /sample-demo.jpg or an in-memory PNG if offline.
 */
export async function loadSampleMediaFile(preferVideo = true): Promise<File> {
  if (preferVideo) {
    try {
      const res = await fetch('/sample-demo.mp4', { cache: 'default' });
      if (res.ok) {
        const blob = await res.blob();
        if (blob.size > 0) {
          return new File([blob], 'blurrify-sample.mp4', {
            type: blob.type || 'video/mp4',
          });
        }
      }
    } catch {
      // Fall through to sample image
    }
  }

  try {
    const res = await fetch('/sample-demo.jpg', { cache: 'default' });
    if (res.ok) {
      const blob = await res.blob();
      if (blob.size > 0) {
        return new File([blob], 'blurrify-sample.jpg', {
          type: blob.type || 'image/jpeg',
        });
      }
    }
  } catch {
    // Fall through to offline canvas fallback
  }

  return createLocalSampleImageFile();
}

function extensionForMime(mime: string): string {
  const normalized = mime.toLowerCase();
  if (normalized === 'image/jpeg') return 'jpg';
  if (normalized === 'image/webp') return 'webp';
  if (normalized === 'video/mp4') return 'mp4';
  if (normalized === 'video/webm') return 'webm';
  if (normalized === 'video/quicktime') return 'mov';
  return 'png';
}

function normalizePastedFile(file: File, index: number, stamp: number): File {
  const rawName = file.name?.trim() ?? '';
  const isGenericImage =
    !rawName ||
    /^image\.(png|jpe?g|webp)$/i.test(rawName) ||
    /^blob$/i.test(rawName);
  if (!isGenericImage) {
    return file;
  }
  const ext = extensionForMime(file.type);
  const prefix = classifyFile(file) === 'video' ? 'pasted-video' : 'pasted-photo';
  const suffix = index > 0 ? `-${index + 1}` : '';
  return new File([file], `${prefix}-${stamp}${suffix}.${ext}`, {
    type: file.type || (prefix === 'pasted-video' ? 'video/mp4' : 'image/png'),
  });
}

/**
 * Extracts supported media files from a clipboard paste event, renaming generic
 * screenshot names (like "image.png") so batch ZIP exports never collide.
 */
export function extractClipboardMediaFiles(
  clipboardData: DataTransfer | null,
  acceptVideo: boolean,
): File[] {
  if (!clipboardData) return [];

  const collected: File[] = [];
  if (clipboardData.items && clipboardData.items.length > 0) {
    for (const item of Array.from(clipboardData.items)) {
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (file) collected.push(file);
    }
  } else if (clipboardData.files && clipboardData.files.length > 0) {
    collected.push(...Array.from(clipboardData.files));
  }

  const stamp = Date.now();
  const out: File[] = [];
  for (let i = 0; i < collected.length; i += 1) {
    const file = collected[i];
    const kind = classifyFile(file);
    if (!kind) continue;
    if (kind === 'video' && !acceptVideo) continue;
    out.push(normalizePastedFile(file, out.length, stamp));
  }
  return out;
}
