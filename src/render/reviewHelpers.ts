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

const REGION_LABEL_MAP: Record<string, string> = {
  AWRAH_HAIR: 'Hair',
  AWRAH_ARMS: 'Arms',
  AWRAH_LEGS: 'Legs',
  AWRAH_FACE: 'Face',
  FACE_FEMALE: 'Face (Female)',
  FACE_MALE: 'Face (Male)',
  FEMALE_BREAST_EXPOSED: 'Exposed chest (female)',
  FEMALE_BREAST_COVERED: 'Covered chest (female)',
  FEMALE_GENITALIA_EXPOSED: 'Exposed lower area',
  FEMALE_GENITALIA_COVERED: 'Covered lower area',
  MALE_GENITALIA_EXPOSED: 'Exposed lower area (male)',
  MALE_BREAST_EXPOSED: 'Exposed chest (male)',
  BUTTOCKS_EXPOSED: 'Exposed rear',
  BUTTOCKS_COVERED: 'Covered rear',
  ANUS_EXPOSED: 'Exposed lower area',
  ANUS_COVERED: 'Covered lower area',
  BELLY_EXPOSED: 'Exposed stomach',
  BELLY_COVERED: 'Covered stomach',
  ARMPITS_EXPOSED: 'Exposed underarms',
  ARMPITS_COVERED: 'Covered underarms',
  FEET_EXPOSED: 'Exposed feet',
  FEET_COVERED: 'Covered feet',
};

export function formatRegionLabel(rawLabel: string): string {
  const mapped = REGION_LABEL_MAP[rawLabel];
  if (mapped) return mapped;
  const cleaned = rawLabel.toLowerCase().replace(/_/g, ' ').trim();
  if (!cleaned) return 'Area';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}
