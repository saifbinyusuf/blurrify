import { describe, expect, it } from 'vitest';
import {
  classifyFile,
  formatDuration,
  validateDroppedFiles,
} from '../src/lib/media';

describe('classifyFile', () => {
  it('classifies videos and images by MIME type and extension fallback', () => {
    expect(classifyFile({ name: 'clip.mp4', type: 'video/mp4' })).toBe('video');
    expect(classifyFile({ name: 'clip.mov', type: '' })).toBe('video');
    expect(classifyFile({ name: 'clip.WEBM', type: '' })).toBe('video');
    expect(classifyFile({ name: 'photo.jpg', type: 'image/jpeg' })).toBe('image');
    expect(classifyFile({ name: 'photo.webp', type: '' })).toBe('image');
    expect(classifyFile({ name: 'notes.txt', type: 'text/plain' })).toBeNull();
  });
});

describe('validateDroppedFiles', () => {
  it('accepts a single video', () => {
    expect(
      validateDroppedFiles([{ name: 'lecture.mp4', type: 'video/mp4' }]),
    ).toEqual({ ok: true, kind: 'video' });
  });

  it('accepts single or batch images', () => {
    expect(
      validateDroppedFiles([
        { name: 'a.jpg', type: 'image/jpeg' },
        { name: 'b.png', type: 'image/png' },
      ]),
    ).toEqual({ ok: true, kind: 'image' });
  });

  it('rejects empty selection, mixed media, multiple videos, and unsupported files', () => {
    expect(validateDroppedFiles([])).toEqual({
      ok: false,
      errorCode: 'empty',
      rejectedNames: [],
    });

    expect(
      validateDroppedFiles([
        { name: 'clip.mp4', type: 'video/mp4' },
        { name: 'photo.png', type: 'image/png' },
      ]),
    ).toEqual({
      ok: false,
      errorCode: 'mixed_media',
      rejectedNames: [],
    });

    expect(
      validateDroppedFiles([
        { name: 'a.mp4', type: 'video/mp4' },
        { name: 'b.mov', type: 'video/quicktime' },
      ]),
    ).toEqual({
      ok: false,
      errorCode: 'multiple_videos',
      rejectedNames: [],
    });

    expect(
      validateDroppedFiles([
        { name: 'a.png', type: 'image/png' },
        { name: 'doc.pdf', type: 'application/pdf' },
      ]),
    ).toEqual({
      ok: false,
      errorCode: 'unsupported',
      rejectedNames: ['doc.pdf'],
    });
  });
});

describe('formatDuration', () => {
  it('formats seconds into m:ss or h:mm:ss', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3661)).toBe('1:01:01');
  });
});
