import { zipSync, type Zippable } from 'fflate';
import { resolveBlurRegionsForFrame } from '../render/filterTracks';
import { BlurCompositor } from '../render/webglBlur';
import type { BlurRenderConfig, ScanResult } from '../types/pipeline';

function pickExportMimeType(originalMime: string): string {
  const normalized = originalMime.toLowerCase();
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') return 'image/jpeg';
  if (normalized === 'image/webp') return 'image/webp';
  return 'image/png';
}

function extensionForMime(mimeType: string): string {
  if (mimeType === 'image/jpeg') return 'jpg';
  if (mimeType === 'image/webp') return 'webp';
  return 'png';
}

export function buildBlurredFilename(originalName: string, mimeType: string): string {
  const targetExt = extensionForMime(pickExportMimeType(mimeType));
  const dotIdx = originalName.lastIndexOf('.');
  const base = dotIdx > 0 ? originalName.slice(0, dotIdx) : originalName || 'image';
  const safeBase = base.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'image';
  return `${safeBase}-blurred.${targetExt}`;
}

export function dedupeFilenames(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const key = name.toLowerCase();
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    if (count === 0) return name;

    const dotIdx = name.lastIndexOf('.');
    if (dotIdx > 0) {
      return `${name.slice(0, dotIdx)}-${count + 1}${name.slice(dotIdx)}`;
    }
    return `${name}-${count + 1}`;
  });
}

async function canvasToBlob(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  mimeType: string,
  quality: number,
): Promise<Blob> {
  if ('convertToBlob' in canvas && typeof canvas.convertToBlob === 'function') {
    return canvas.convertToBlob({ type: mimeType, quality });
  }
  return new Promise<Blob>((resolve, reject) => {
    (canvas as HTMLCanvasElement).toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode blurred image'));
      },
      mimeType,
      quality,
    );
  });
}

export async function renderBlurredImageBlob(
  file: File,
  scanResult: ScanResult,
  renderConfig: BlurRenderConfig,
): Promise<{ blob: Blob; filename: string; mimeType: string }> {
  const bitmap = await createImageBitmap(file);
  const mimeType = pickExportMimeType(file.type);
  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(bitmap.width, bitmap.height)
      : document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;

  const compositor = new BlurCompositor(canvas);
  try {
    const regions = resolveBlurRegionsForFrame(scanResult, renderConfig, 0);
    compositor.render(bitmap, regions, renderConfig);
    const blob = await canvasToBlob(canvas, mimeType, 0.92);
    return {
      blob,
      filename: buildBlurredFilename(file.name, mimeType),
      mimeType,
    };
  } finally {
    compositor.dispose();
    bitmap.close();
  }
}

export function createBatchZipBlob(
  entries: ReadonlyArray<{ filename: string; bytes: Uint8Array }>,
): Blob {
  const uniqueNames = dedupeFilenames(entries.map((e) => e.filename));
  const files: Zippable = {};
  for (let i = 0; i < entries.length; i += 1) {
    // level 0 (store mode) is instant and lossless for already-compressed JPEG/PNG/WebP
    files[uniqueNames[i]] = entries[i].bytes;
  }
  const zipped = zipSync(files, { level: 0 });
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  return new Blob([copy], { type: 'application/zip' });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
