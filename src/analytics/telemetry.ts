import type {
  BlurStyle,
  ExecutionBackend,
  PresetMode,
  QualityTier,
  StrictnessLevel,
} from '../types/pipeline';

declare global {
  interface Window {
    umami?: {
      track: (eventName: string, eventData?: Record<string, string | number | boolean>) => void;
    };
  }
}

export type DurationBucket = '<30s' | '30s-2m' | '2m-5m' | '>5m';
export type ResolutionBucket = '<=720p' | '1080p' | '>1080p';
export type BatchSizeBucket = '1' | '2-5' | '6-20' | '>20';
export type RealtimeRatioBucket = '<0.5x' | '0.5x-1x' | '1x-2x' | '>2x';

export function bucketDuration(seconds: number): DurationBucket {
  if (seconds < 30) return '<30s';
  if (seconds < 120) return '30s-2m';
  if (seconds <= 300) return '2m-5m';
  return '>5m';
}

export function bucketResolution(width: number, height: number): ResolutionBucket {
  const shortSide = Math.min(width, height);
  if (shortSide <= 720) return '<=720p';
  if (shortSide <= 1080) return '1080p';
  return '>1080p';
}

export function bucketBatchSize(count: number): BatchSizeBucket {
  if (count <= 1) return '1';
  if (count <= 5) return '2-5';
  if (count <= 20) return '6-20';
  return '>20';
}

export function bucketRealtimeRatio(
  durationSec: number,
  exportMs: number,
): RealtimeRatioBucket {
  if (
    !Number.isFinite(durationSec) ||
    durationSec <= 0 ||
    !Number.isFinite(exportMs) ||
    exportMs <= 0
  ) {
    return '<0.5x';
  }
  const ratio = durationSec / (exportMs / 1000);
  if (ratio < 0.5) return '<0.5x';
  if (ratio < 1) return '0.5x-1x';
  if (ratio < 2) return '1x-2x';
  return '>2x';
}

export type TelemetryEventMap = {
  model_loaded: {
    model_group: string;
    tier: QualityTier;
    cached: boolean;
    backend: ExecutionBackend;
  };
  scan_completed: {
    media_type: 'video' | 'image';
    mode: PresetMode;
    tier: QualityTier;
    duration_bucket: DurationBucket;
    backend: ExecutionBackend;
  };
  video_converted: {
    mode: PresetMode;
    strictness: StrictnessLevel;
    blur_style: BlurStyle;
    duration_bucket: DurationBucket;
    resolution_bucket: ResolutionBucket;
    audio_muted: boolean;
    realtime_ratio_bucket: string;
  };
  image_converted: {
    mode: PresetMode;
    blur_style: BlurStyle;
    batch_size_bucket: BatchSizeBucket;
  };
};

/**
 * Privacy-safe Umami event dispatcher. Silently no-ops when offline, blocked, or unconfigured.
 */
export function trackEvent<K extends keyof TelemetryEventMap>(
  eventName: K,
  payload: TelemetryEventMap[K],
): void {
  if (typeof window === 'undefined' || !navigator.onLine) return;
  try {
    window.umami?.track(eventName, payload);
  } catch {
    // Telemetry must never surface errors or block user workflows
  }
}
