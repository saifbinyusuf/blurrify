import { describe, expect, it } from 'vitest';
import {
  DEFAULT_USER_PREFERENCES,
  getDefaultTierForDevice,
  hasCustomPreferences,
  readStoredPreferences,
  sanitizePreferences,
} from '../src/lib/preferences';

describe('user preferences helpers', () => {
  it('returns defaults for invalid or empty inputs', () => {
    expect(sanitizePreferences(null)).toEqual(DEFAULT_USER_PREFERENCES);
    expect(sanitizePreferences(undefined)).toEqual(DEFAULT_USER_PREFERENCES);
    expect(sanitizePreferences('bad')).toEqual(DEFAULT_USER_PREFERENCES);
    expect(sanitizePreferences({})).toEqual(DEFAULT_USER_PREFERENCES);
  });

  it('validates enums, clamps numeric ranges, and deduplicates extra classes', () => {
    const result = sanitizePreferences({
      preset: 'nsfw_awrah',
      strictness: 'invalid',
      tier: 'high',
      blurStyle: 'pixelate',
      muteAudio: true,
      autoConvert: true,
      intensity: 140.4,
      maskPaddingPx: -5,
      temporalPaddingSec: 0.73,
      blurFemaleFaceInNsfwMode: true,
      nsfwExtraClasses: [
        'AWRAH_HAIR',
        'AWRAH_HAIR',
        'INVALID_CLASS',
        'ARMPITS_EXPOSED',
        42,
      ],
    });

    expect(result).toEqual({
      preset: 'nsfw_awrah',
      strictness: 'balanced',
      tier: 'high',
      blurStyle: 'pixelate',
      muteAudio: true,
      autoConvert: true,
      intensity: 100,
      maskPaddingPx: 0,
      temporalPaddingSec: 0.75,
      blurFemaleFaceInNsfwMode: true,
      nsfwExtraClasses: ['AWRAH_HAIR', 'ARMPITS_EXPOSED'],
    });
  });

  it('defaults to high accuracy on desktop and standard on low-RAM mobile', () => {
    expect(DEFAULT_USER_PREFERENCES.tier).toBe('high');
    expect(getDefaultTierForDevice(false)).toBe('high');
    expect(getDefaultTierForDevice(true)).toBe('standard');
    expect(
      hasCustomPreferences(
        { ...DEFAULT_USER_PREFERENCES, tier: 'standard' },
        'standard',
      ),
    ).toBe(false);
    expect(
      hasCustomPreferences(
        { ...DEFAULT_USER_PREFERENCES, tier: 'standard' },
        'high',
      ),
    ).toBe(true);
  });

  it('detects whether preferences differ from defaults', () => {
    expect(hasCustomPreferences(DEFAULT_USER_PREFERENCES)).toBe(false);
    expect(
      hasCustomPreferences({
        ...DEFAULT_USER_PREFERENCES,
        intensity: 80,
      }),
    ).toBe(true);
    expect(
      hasCustomPreferences({
        ...DEFAULT_USER_PREFERENCES,
        nsfwExtraClasses: ['AWRAH_HAIR'],
      }),
    ).toBe(true);
    expect(
      hasCustomPreferences({
        ...DEFAULT_USER_PREFERENCES,
        preset: 'all_faces',
      }),
    ).toBe(true);
  });

  it('handles SSR / missing window safely when reading stored preferences', () => {
    expect(readStoredPreferences()).toBeNull();
  });
});
