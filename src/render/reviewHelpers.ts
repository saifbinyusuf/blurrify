import type { CSSProperties } from 'react';

export function sliderStyle(
  value: number,
  min: number,
  max: number,
): CSSProperties {
  return {
    '--attr-min': String(min),
    '--attr-max': String(max),
    '--control-value': String(value),
  } as CSSProperties;
}

export function formatTimecode(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00.00';
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(2)}`;
}

export function formatSecCompact(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.00s';
  if (sec < 60) return `${sec.toFixed(2)}s`;
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

/**
 * Computes aspect-preserving preview canvas dimensions capped at maxLongSide
 * so interactive scrubbing stays fast even on 4K source videos.
 */
export function computePreviewDimensions(
  sourceWidth: number,
  sourceHeight: number,
  maxLongSide = 1280,
): { width: number; height: number } {
  const safeW = Math.max(16, Math.round(sourceWidth));
  const safeH = Math.max(16, Math.round(sourceHeight));
  const longSide = Math.max(safeW, safeH);
  if (longSide <= maxLongSide) {
    return { width: safeW, height: safeH };
  }
  const scale = maxLongSide / longSide;
  return {
    width: Math.max(16, Math.round(safeW * scale)),
    height: Math.max(16, Math.round(safeH * scale)),
  };
}
