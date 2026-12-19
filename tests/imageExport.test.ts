import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  buildBlurredFilename,
  createBatchZipBlob,
  dedupeFilenames,
} from '../src/lib/imageExport';

describe('imageExport helpers', () => {
  it('builds safe blurred filenames preserving target format extension', () => {
    expect(buildBlurredFilename('portrait.jpg', 'image/jpeg')).toBe('portrait-blurred.jpg');
    expect(buildBlurredFilename('scene.png', 'image/png')).toBe('scene-blurred.png');
    expect(buildBlurredFilename('shot.webp', 'image/webp')).toBe('shot-blurred.webp');
    expect(buildBlurredFilename('noext', 'image/png')).toBe('noext-blurred.png');
  });

  it('deduplicates colliding batch filenames', () => {
    expect(
      dedupeFilenames(['photo-blurred.jpg', 'photo-blurred.jpg', 'PHOTO-BLURRED.jpg']),
    ).toEqual(['photo-blurred.jpg', 'photo-blurred-2.jpg', 'PHOTO-BLURRED-3.jpg']);
  });

  it('creates a valid store-mode ZIP blob with exact file contents', async () => {
    const fileA = new Uint8Array([10, 20, 30, 40, 50]);
    const fileB = new Uint8Array([99, 100, 101]);

    const blob = createBatchZipBlob([
      { filename: 'shot-blurred.png', bytes: fileA },
      { filename: 'shot-blurred.png', bytes: fileB },
    ]);

    expect(blob.type).toBe('application/zip');
    const raw = new Uint8Array(await blob.arrayBuffer());
    // Local file header magic: PK\x03\x04
    expect(raw[0]).toBe(0x50);
    expect(raw[1]).toBe(0x4b);
    expect(raw[2]).toBe(0x03);
    expect(raw[3]).toBe(0x04);

    const unzipped = unzipSync(raw);
    expect(Object.keys(unzipped).sort()).toEqual([
      'shot-blurred-2.png',
      'shot-blurred.png',
    ]);
    expect(unzipped['shot-blurred.png']).toEqual(fileA);
    expect(unzipped['shot-blurred-2.png']).toEqual(fileB);
  });
});
