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
    realtime_ratio_bucket: RealtimeRatioBucket;
  };
  image_converted: {
    mode: PresetMode;
    blur_style: BlurStyle;
    batch_size_bucket: BatchSizeBucket;
  };
};

export interface AnalyticsEnv {
  VITE_UMAMI_WEBSITE_ID?: string;
  VITE_UMAMI_SCRIPT_URL?: string;
  VITE_CF_BEACON_TOKEN?: string;
}

const DEFAULT_UMAMI_SCRIPT_URL = 'https://cloud.umami.is/script.js';
const CLOUDFLARE_BEACON_SCRIPT_URL = 'https://static.cloudflareinsights.com/beacon.min.js';

const ALLOWED_EVENT_KEYS: { [K in keyof TelemetryEventMap]: ReadonlySet<string> } = {
  model_loaded: new Set(['model_group', 'tier', 'cached', 'backend']),
  scan_completed: new Set(['media_type', 'mode', 'tier', 'duration_bucket', 'backend']),
  video_converted: new Set([
    'mode',
    'strictness',
    'blur_style',
    'duration_bucket',
    'resolution_bucket',
    'audio_muted',
    'realtime_ratio_bucket',
  ]),
  image_converted: new Set(['mode', 'blur_style', 'batch_size_bucket']),
};

const reportedModelLoads = new Set<string>();
let analyticsInitialized = false;

export function isDoNotTrackEnabled(): boolean {
  if (typeof navigator === 'undefined' && typeof window === 'undefined') {
    return false;
  }
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { msDoNotTrack?: string })
      : undefined;
  const win =
    typeof window !== 'undefined'
      ? (window as Window & { doNotTrack?: string })
      : undefined;
  return nav?.doNotTrack === '1' || win?.doNotTrack === '1' || nav?.msDoNotTrack === '1';
}

function isSafeStringValue(value: string): boolean {
  if (value.length > 64) return false;
  const lower = value.toLowerCase();
  if (
    lower.includes('data:') ||
    lower.includes('blob:') ||
    lower.includes('http://') ||
    lower.includes('https://') ||
    value.includes('/') ||
    value.includes('\\')
  ) {
    return false;
  }
  return true;
}

function sanitizeEventPayload<K extends keyof TelemetryEventMap>(
  eventName: K,
  payload: TelemetryEventMap[K],
): Record<string, string | number | boolean> {
  const allowed = ALLOWED_EVENT_KEYS[eventName];
  const sanitized: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (!allowed.has(key)) continue;
    if (typeof value === 'boolean') {
      sanitized[key] = value;
    } else if (typeof value === 'number') {
      if (Number.isFinite(value)) {
        sanitized[key] = value;
      }
    } else if (typeof value === 'string' && isSafeStringValue(value)) {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

function parseHttpsUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function resetTelemetrySessionForTests(): void {
  reportedModelLoads.clear();
  analyticsInitialized = false;
}

/**
 * Optionally injects Umami Cloud and Cloudflare Web Analytics scripts when configured,
 * online, and Do Not Track is not enabled. Never sets crossOrigin so COEP: credentialless
 * does not block third-party analytics scripts lacking CORP/ACAO headers.
 */
export function initAnalytics(
  envOverride?: AnalyticsEnv,
): { umami: boolean; cloudflare: boolean } {
  const result = { umami: false, cloudflare: false };
  if (
    typeof document === 'undefined' ||
    typeof window === 'undefined' ||
    typeof navigator === 'undefined'
  ) {
    return result;
  }
  if (!navigator.onLine || isDoNotTrackEnabled()) {
    return result;
  }
  if (analyticsInitialized && !envOverride) {
    return result;
  }

  try {
    const env: AnalyticsEnv = envOverride ?? {
      VITE_UMAMI_WEBSITE_ID: import.meta.env.VITE_UMAMI_WEBSITE_ID,
      VITE_UMAMI_SCRIPT_URL: import.meta.env.VITE_UMAMI_SCRIPT_URL,
      VITE_CF_BEACON_TOKEN: import.meta.env.VITE_CF_BEACON_TOKEN,
    };

    const websiteId = env.VITE_UMAMI_WEBSITE_ID?.trim() ?? '';
    const rawUmamiUrl = env.VITE_UMAMI_SCRIPT_URL?.trim() || DEFAULT_UMAMI_SCRIPT_URL;
    const umamiUrl = parseHttpsUrl(rawUmamiUrl);
    if (
      websiteId &&
      umamiUrl &&
      !document.querySelector('script[data-blurrify-analytics="umami"]')
    ) {
      const script = document.createElement('script');
      script.async = true;
      script.defer = true;
      script.src = umamiUrl;
      script.dataset.websiteId = websiteId;
      script.dataset.doNotTrack = 'true';
      script.dataset.blurrifyAnalytics = 'umami';
      script.referrerPolicy = 'strict-origin-when-cross-origin';
      document.head.appendChild(script);
      result.umami = true;
    }

    const cfToken = env.VITE_CF_BEACON_TOKEN?.trim() ?? '';
    if (
      cfToken &&
      !document.querySelector('script[data-blurrify-analytics="cf"]')
    ) {
      const script = document.createElement('script');
      script.defer = true;
      script.src = CLOUDFLARE_BEACON_SCRIPT_URL;
      script.dataset.cfBeacon = JSON.stringify({ token: cfToken });
      script.dataset.blurrifyAnalytics = 'cf';
      script.referrerPolicy = 'strict-origin-when-cross-origin';
      document.head.appendChild(script);
      result.cloudflare = true;
    }

    analyticsInitialized = true;
  } catch {
    // Analytics must never throw or block app startup
  }

  return result;
}

/**
 * Privacy-safe Umami event dispatcher. Silently no-ops when offline, DNT-enabled,
 * blocked, or unconfigured. Strips any non-allowlisted or path-like values.
 */
export function trackEvent<K extends keyof TelemetryEventMap>(
  eventName: K,
  payload: TelemetryEventMap[K],
): void {
  if (
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !navigator.onLine ||
    isDoNotTrackEnabled()
  ) {
    return;
  }
  try {
    const sanitized = sanitizeEventPayload(eventName, payload);
    if (eventName === 'model_loaded') {
      const dedupKey = `${String(sanitized.model_group ?? '')}:${String(sanitized.tier ?? '')}:${String(sanitized.backend ?? '')}`;
      if (reportedModelLoads.has(dedupKey)) return;
      if (typeof window.umami?.track === 'function') {
        reportedModelLoads.add(dedupKey);
        window.umami.track(eventName, sanitized);
      }
      return;
    }
    window.umami?.track(eventName, sanitized);
  } catch {
    // Telemetry must never surface errors or block user workflows
  }
}
