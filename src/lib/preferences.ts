import { getDefaultConfidenceThreshold } from '../config/models';
import { NUDENET_CONFIGURABLE_CLASSES } from '../ml/detectors/nudenet';
import { SEGFORMER_AWRAH_CLASSES } from '../ml/detectors/segformerClothes';
import type {
  BlurRenderConfig,
  BlurStyle,
  PresetMode,
  QualityTier,
  SessionConfig,
  StrictnessLevel,
} from '../types/pipeline';

export const PREFERENCES_STORAGE_KEY = 'blurrify-preferences-v1';

export interface RenderStylePreferences {
  intensity: number;
  maskPaddingPx: number;
  temporalPaddingSec: number;
  blurFemaleFaceInNsfwMode: boolean;
  nsfwExtraClasses: string[];
}

export interface StoredUserPreferences extends RenderStylePreferences {
  preset: PresetMode;
  strictness: StrictnessLevel;
  tier: QualityTier;
  blurStyle: BlurStyle;
  muteAudio: boolean;
  autoConvert: boolean;
}

export const DEFAULT_RENDER_PREFS: RenderStylePreferences = {
  intensity: 75,
  maskPaddingPx: 8,
  temporalPaddingSec: 0.3,
  blurFemaleFaceInNsfwMode: false,
  nsfwExtraClasses: [],
};

export const DEFAULT_USER_PREFERENCES: StoredUserPreferences = {
  preset: 'women',
  strictness: 'balanced',
  tier: 'high',
  blurStyle: 'gaussian',
  muteAudio: false,
  autoConvert: false,
  ...DEFAULT_RENDER_PREFS,
};

export function getDefaultTierForDevice(isMobileOrLowRam: boolean): QualityTier {
  return isMobileOrLowRam ? 'standard' : 'high';
}

const VALID_PRESETS = new Set<string>(['women', 'nsfw_awrah', 'men', 'all_faces']);
const VALID_STRICTNESS = new Set<string>(['balanced', 'strict']);
const VALID_TIERS = new Set<string>(['standard', 'high']);
const VALID_STYLES = new Set<string>(['gaussian', 'pixelate', 'solid_black']);
const VALID_EXTRA_CLASSES = new Set<string>([
  ...SEGFORMER_AWRAH_CLASSES,
  ...NUDENET_CONFIGURABLE_CLASSES,
]);

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampTemporalPadding(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const clamped = Math.max(0, Math.min(1, value));
  return Math.round(clamped * 20) / 20;
}

function sanitizeExtraClasses(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === 'string' && VALID_EXTRA_CLASSES.has(item) && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

export function sanitizePreferences(raw: unknown): StoredUserPreferences {
  const src =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

  return {
    preset:
      typeof src.preset === 'string' && VALID_PRESETS.has(src.preset)
        ? (src.preset as PresetMode)
        : DEFAULT_USER_PREFERENCES.preset,
    strictness:
      typeof src.strictness === 'string' && VALID_STRICTNESS.has(src.strictness)
        ? (src.strictness as StrictnessLevel)
        : DEFAULT_USER_PREFERENCES.strictness,
    tier:
      typeof src.tier === 'string' && VALID_TIERS.has(src.tier)
        ? (src.tier as QualityTier)
        : DEFAULT_USER_PREFERENCES.tier,
    blurStyle:
      typeof src.blurStyle === 'string' && VALID_STYLES.has(src.blurStyle)
        ? (src.blurStyle as BlurStyle)
        : DEFAULT_USER_PREFERENCES.blurStyle,
    muteAudio:
      typeof src.muteAudio === 'boolean'
        ? src.muteAudio
        : DEFAULT_USER_PREFERENCES.muteAudio,
    autoConvert:
      typeof src.autoConvert === 'boolean'
        ? src.autoConvert
        : DEFAULT_USER_PREFERENCES.autoConvert,
    intensity: clampInt(
      src.intensity,
      1,
      100,
      DEFAULT_USER_PREFERENCES.intensity,
    ),
    maskPaddingPx: clampInt(
      src.maskPaddingPx,
      0,
      40,
      DEFAULT_USER_PREFERENCES.maskPaddingPx,
    ),
    temporalPaddingSec: clampTemporalPadding(
      src.temporalPaddingSec,
      DEFAULT_USER_PREFERENCES.temporalPaddingSec,
    ),
    blurFemaleFaceInNsfwMode:
      typeof src.blurFemaleFaceInNsfwMode === 'boolean'
        ? src.blurFemaleFaceInNsfwMode
        : DEFAULT_USER_PREFERENCES.blurFemaleFaceInNsfwMode,
    nsfwExtraClasses: sanitizeExtraClasses(src.nsfwExtraClasses),
  };
}

export function readStoredPreferences(): StoredUserPreferences | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return sanitizePreferences(parsed);
  } catch {
    return null;
  }
}

export function persistPreferences(prefs: StoredUserPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify(sanitizePreferences(prefs)),
    );
  } catch {
    // Ignore storage access errors in restricted privacy contexts
  }
}

export function clearStoredPreferences(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(PREFERENCES_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function hasCustomPreferences(
  prefs: StoredUserPreferences,
  defaultTier: QualityTier = DEFAULT_USER_PREFERENCES.tier,
): boolean {
  const a = sanitizePreferences(prefs);
  const b = DEFAULT_USER_PREFERENCES;

  if (
    a.preset !== b.preset ||
    a.strictness !== b.strictness ||
    a.tier !== defaultTier ||
    a.blurStyle !== b.blurStyle ||
    a.muteAudio !== b.muteAudio ||
    a.autoConvert !== b.autoConvert ||
    a.intensity !== b.intensity ||
    a.maskPaddingPx !== b.maskPaddingPx ||
    Math.abs(a.temporalPaddingSec - b.temporalPaddingSec) > 1e-6 ||
    a.blurFemaleFaceInNsfwMode !== b.blurFemaleFaceInNsfwMode
  ) {
    return true;
  }

  if (a.nsfwExtraClasses.length !== b.nsfwExtraClasses.length) {
    return true;
  }
  const sortedA = [...a.nsfwExtraClasses].sort();
  const sortedB = [...b.nsfwExtraClasses].sort();
  return sortedA.some((item, idx) => item !== sortedB[idx]);
}

export function buildRenderConfigFromPreferences(
  config: SessionConfig,
  renderPrefs: RenderStylePreferences,
): BlurRenderConfig {
  return {
    style: config.blurStyle,
    intensity: renderPrefs.intensity,
    maskPaddingPx: renderPrefs.maskPaddingPx,
    temporalPaddingSec: renderPrefs.temporalPaddingSec,
    strictness: config.strictness,
    confidenceThreshold: getDefaultConfidenceThreshold(config.preset),
    blurFemaleFaceInNsfwMode: renderPrefs.blurFemaleFaceInNsfwMode,
    nsfwExtraClasses: [...renderPrefs.nsfwExtraClasses],
  };
}
