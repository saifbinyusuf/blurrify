import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bucketBatchSize,
  bucketDuration,
  bucketRealtimeRatio,
  bucketResolution,
  initAnalytics,
  isDoNotTrackEnabled,
  resetTelemetrySessionForTests,
  trackEvent,
} from '../src/analytics/telemetry';

interface MockScriptElement {
  async: boolean;
  defer: boolean;
  src: string;
  crossOrigin?: string;
  referrerPolicy: string;
  dataset: Record<string, string>;
}

function installBrowserMocks(options?: {
  onLine?: boolean;
  doNotTrack?: string | null;
  windowDnt?: string | null;
  umamiTrack?: (eventName: string, data?: Record<string, string | number | boolean>) => void;
}) {
  const scripts: MockScriptElement[] = [];

  const mockDocument = {
    head: {
      appendChild: vi.fn((el: MockScriptElement) => {
        scripts.push(el);
        return el;
      }),
    },
    createElement: vi.fn(() => ({
      async: false,
      defer: false,
      src: '',
      referrerPolicy: '',
      dataset: {} as Record<string, string>,
    })),
    querySelector: vi.fn((selector: string) => {
      const match = selector.match(/data-blurrify-analytics="([^"]+)"/);
      if (!match) return null;
      return scripts.find((s) => s.dataset.blurrifyAnalytics === match[1]) ?? null;
    }),
  };

  const mockWindow: {
    doNotTrack?: string;
    umami?: {
      track: (eventName: string, data?: Record<string, string | number | boolean>) => void;
    };
  } = {};

  if (options?.windowDnt) {
    mockWindow.doNotTrack = options.windowDnt;
  }
  if (options?.umamiTrack) {
    mockWindow.umami = { track: options.umamiTrack };
  }

  const mockNavigator = {
    onLine: options?.onLine ?? true,
    doNotTrack: options?.doNotTrack ?? null,
    msDoNotTrack: null as string | null,
  };

  vi.stubGlobal('window', mockWindow);
  vi.stubGlobal('document', mockDocument);
  vi.stubGlobal('navigator', mockNavigator);

  return { scripts, mockDocument, mockWindow, mockNavigator };
}

describe('telemetry bucketing helpers', () => {
  it('buckets video duration according to spec', () => {
    expect(bucketDuration(0)).toBe('<30s');
    expect(bucketDuration(29.9)).toBe('<30s');
    expect(bucketDuration(30)).toBe('30s-2m');
    expect(bucketDuration(119.9)).toBe('30s-2m');
    expect(bucketDuration(120)).toBe('2m-5m');
    expect(bucketDuration(300)).toBe('2m-5m');
    expect(bucketDuration(300.1)).toBe('>5m');
  });

  it('buckets resolution by short side', () => {
    expect(bucketResolution(1280, 720)).toBe('<=720p');
    expect(bucketResolution(720, 1280)).toBe('<=720p');
    expect(bucketResolution(1920, 1080)).toBe('1080p');
    expect(bucketResolution(1080, 1920)).toBe('1080p');
    expect(bucketResolution(3840, 2160)).toBe('>1080p');
  });

  it('buckets image batch sizes', () => {
    expect(bucketBatchSize(1)).toBe('1');
    expect(bucketBatchSize(2)).toBe('2-5');
    expect(bucketBatchSize(5)).toBe('2-5');
    expect(bucketBatchSize(6)).toBe('6-20');
    expect(bucketBatchSize(20)).toBe('6-20');
    expect(bucketBatchSize(21)).toBe('>20');
  });

  it('buckets export realtime ratio safely', () => {
    expect(bucketRealtimeRatio(0, 1000)).toBe('<0.5x');
    expect(bucketRealtimeRatio(-5, 1000)).toBe('<0.5x');
    expect(bucketRealtimeRatio(10, 0)).toBe('<0.5x');
    expect(bucketRealtimeRatio(Number.NaN, 1000)).toBe('<0.5x');
    expect(bucketRealtimeRatio(10, 25000)).toBe('<0.5x'); // 0.4x
    expect(bucketRealtimeRatio(10, 15000)).toBe('0.5x-1x'); // 0.67x
    expect(bucketRealtimeRatio(10, 8000)).toBe('1x-2x'); // 1.25x
    expect(bucketRealtimeRatio(10, 2000)).toBe('>2x'); // 5x
  });
});

describe('telemetry trackEvent privacy & guards', () => {
  beforeEach(() => {
    resetTelemetrySessionForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('dispatches all 4 events with exact anonymous payloads when online', () => {
    const spy = vi.fn();
    installBrowserMocks({ onLine: true, umamiTrack: spy });

    trackEvent('model_loaded', {
      model_group: 'yunet-2023mar',
      tier: 'standard',
      cached: true,
      backend: 'webgpu',
    });
    trackEvent('scan_completed', {
      media_type: 'video',
      mode: 'all_faces',
      tier: 'standard',
      duration_bucket: '<30s',
      backend: 'webgpu',
    });
    trackEvent('image_converted', {
      mode: 'all_faces',
      blur_style: 'gaussian',
      batch_size_bucket: '1',
    });
    trackEvent('video_converted', {
      mode: 'women',
      strictness: 'balanced',
      blur_style: 'pixelate',
      duration_bucket: '30s-2m',
      resolution_bucket: '1080p',
      audio_muted: false,
      realtime_ratio_bucket: '>2x',
    });

    expect(spy).toHaveBeenCalledTimes(4);
    expect(spy).toHaveBeenNthCalledWith(1, 'model_loaded', {
      model_group: 'yunet-2023mar',
      tier: 'standard',
      cached: true,
      backend: 'webgpu',
    });
    expect(spy).toHaveBeenNthCalledWith(4, 'video_converted', {
      mode: 'women',
      strictness: 'balanced',
      blur_style: 'pixelate',
      duration_bucket: '30s-2m',
      resolution_bucket: '1080p',
      audio_muted: false,
      realtime_ratio_bucket: '>2x',
    });
  });

  it('deduplicates model_loaded per session until reset', () => {
    const spy = vi.fn();
    installBrowserMocks({ onLine: true, umamiTrack: spy });

    const payload = {
      model_group: 'yunet-2023mar',
      tier: 'standard' as const,
      cached: true,
      backend: 'webgpu' as const,
    };

    trackEvent('model_loaded', payload);
    trackEvent('model_loaded', payload);
    expect(spy).toHaveBeenCalledTimes(1);

    // Different tier is still reported
    trackEvent('model_loaded', { ...payload, tier: 'high' });
    expect(spy).toHaveBeenCalledTimes(2);

    resetTelemetrySessionForTests();
    trackEvent('model_loaded', payload);
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it('no-ops offline, under Do Not Track, without umami, and catches errors', () => {
    const spy = vi.fn();
    installBrowserMocks({ onLine: false, umamiTrack: spy });
    trackEvent('image_converted', {
      mode: 'all_faces',
      blur_style: 'gaussian',
      batch_size_bucket: '1',
    });
    expect(spy).not.toHaveBeenCalled();

    installBrowserMocks({ onLine: true, doNotTrack: '1', umamiTrack: spy });
    expect(isDoNotTrackEnabled()).toBe(true);
    trackEvent('image_converted', {
      mode: 'all_faces',
      blur_style: 'gaussian',
      batch_size_bucket: '1',
    });
    expect(spy).not.toHaveBeenCalled();

    installBrowserMocks({ onLine: true, windowDnt: '1', umamiTrack: spy });
    expect(isDoNotTrackEnabled()).toBe(true);
    trackEvent('image_converted', {
      mode: 'all_faces',
      blur_style: 'gaussian',
      batch_size_bucket: '1',
    });
    expect(spy).not.toHaveBeenCalled();

    // Missing umami object
    installBrowserMocks({ onLine: true });
    expect(() =>
      trackEvent('image_converted', {
        mode: 'all_faces',
        blur_style: 'gaussian',
        batch_size_bucket: '1',
      }),
    ).not.toThrow();

    // Throwing umami.track
    installBrowserMocks({
      onLine: true,
      umamiTrack: () => {
        throw new Error('Blocked');
      },
    });
    expect(() =>
      trackEvent('image_converted', {
        mode: 'all_faces',
        blur_style: 'gaussian',
        batch_size_bucket: '1',
      }),
    ).not.toThrow();
  });

  it('strips non-allowlisted keys and drops path/URL/data-URI strings', () => {
    const spy = vi.fn();
    installBrowserMocks({ onLine: true, umamiTrack: spy });

    trackEvent('model_loaded', {
      model_group: 'https://evil.test/secret.mp4',
      tier: 'standard',
      cached: false,
      backend: 'wasm_mt',
      filename: 'private.mp4',
      fileSize: 999999,
      thumbnail: 'data:image/png;base64,abc',
    } as unknown as Parameters<typeof trackEvent<'model_loaded'>>[1]);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith('model_loaded', {
      tier: 'standard',
      cached: false,
      backend: 'wasm_mt',
    });

    resetTelemetrySessionForTests();
    trackEvent('model_loaded', {
      model_group: 'data:image/png;base64,abc',
      tier: 'standard',
      cached: false,
      backend: 'wasm_mt',
    });
    expect(spy).toHaveBeenLastCalledWith('model_loaded', {
      tier: 'standard',
      cached: false,
      backend: 'wasm_mt',
    });
  });
});

describe('initAnalytics script loader', () => {
  beforeEach(() => {
    resetTelemetrySessionForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('no-ops when env vars are unset, offline, or DNT is enabled', () => {
    const a = installBrowserMocks({ onLine: true });
    expect(initAnalytics({})).toEqual({ umami: false, cloudflare: false });
    expect(a.scripts).toHaveLength(0);

    resetTelemetrySessionForTests();
    const b = installBrowserMocks({ onLine: false });
    expect(
      initAnalytics({
        VITE_UMAMI_WEBSITE_ID: 'site-123',
        VITE_CF_BEACON_TOKEN: 'cf-123',
      }),
    ).toEqual({ umami: false, cloudflare: false });
    expect(b.scripts).toHaveLength(0);

    resetTelemetrySessionForTests();
    const c = installBrowserMocks({ onLine: true, doNotTrack: '1' });
    expect(
      initAnalytics({
        VITE_UMAMI_WEBSITE_ID: 'site-123',
        VITE_CF_BEACON_TOKEN: 'cf-123',
      }),
    ).toEqual({ umami: false, cloudflare: false });
    expect(c.scripts).toHaveLength(0);
  });

  it('injects Umami and Cloudflare scripts without crossOrigin and is idempotent', () => {
    const { scripts } = installBrowserMocks({ onLine: true });
    const env = {
      VITE_UMAMI_WEBSITE_ID: 'abc-123',
      VITE_UMAMI_SCRIPT_URL: 'https://analytics.example.com/script.js',
      VITE_CF_BEACON_TOKEN: 'token-xyz',
    };

    expect(initAnalytics(env)).toEqual({ umami: true, cloudflare: true });
    expect(scripts).toHaveLength(2);

    const umami = scripts[0];
    expect(umami.src).toBe('https://analytics.example.com/script.js');
    expect(umami.async).toBe(true);
    expect(umami.defer).toBe(true);
    expect(umami.crossOrigin).toBeUndefined();
    expect(umami.dataset.websiteId).toBe('abc-123');
    expect(umami.dataset.doNotTrack).toBe('true');
    expect(umami.dataset.blurrifyAnalytics).toBe('umami');

    const cf = scripts[1];
    expect(cf.src).toBe('https://static.cloudflareinsights.com/beacon.min.js');
    expect(cf.defer).toBe(true);
    expect(cf.crossOrigin).toBeUndefined();
    expect(cf.dataset.cfBeacon).toBe(JSON.stringify({ token: 'token-xyz' }));
    expect(cf.dataset.blurrifyAnalytics).toBe('cf');

    // Second call is idempotent
    expect(initAnalytics(env)).toEqual({ umami: false, cloudflare: false });
    expect(scripts).toHaveLength(2);
  });

  it('rejects non-HTTPS Umami script URLs', () => {
    const { scripts } = installBrowserMocks({ onLine: true });
    expect(
      initAnalytics({
        VITE_UMAMI_WEBSITE_ID: 'abc-123',
        VITE_UMAMI_SCRIPT_URL: 'http://insecure.example.com/script.js',
      }),
    ).toEqual({ umami: false, cloudflare: false });
    expect(scripts).toHaveLength(0);
  });
});
