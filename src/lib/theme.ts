import { BRAND } from '../config/brand';

export type ColorScheme = 'light' | 'dark';
export type ThemePreference = 'system' | ColorScheme;

/**
 * Two-state toggle rule from Modern Web Guidance:
 * target = opposite of currently rendered scheme.
 * If target differs from systemScheme, store it literally;
 * if target matches systemScheme, return 'system' (remove stored override).
 */
export function computeNextThemePreference(
  currentResolved: ColorScheme,
  systemScheme: ColorScheme,
): ThemePreference {
  const target: ColorScheme = currentResolved === 'dark' ? 'light' : 'dark';
  return target === systemScheme ? 'system' : target;
}

export function resolveTheme(
  preference: ThemePreference,
  systemScheme: ColorScheme,
): ColorScheme {
  return preference === 'system' ? systemScheme : preference;
}

export function getSystemColorScheme(): ColorScheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'dark';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function readStoredThemePreference(): ThemePreference {
  if (typeof window === 'undefined') return 'system';
  try {
    const val = window.localStorage.getItem(BRAND.themeStorageKey);
    if (val === 'light' || val === 'dark') {
      return val;
    }
  } catch {
    // Ignore storage access errors in restricted privacy contexts
  }
  return 'system';
}

export function persistThemePreference(preference: ThemePreference): void {
  if (typeof window === 'undefined') return;
  try {
    if (preference === 'system') {
      window.localStorage.removeItem(BRAND.themeStorageKey);
    } else {
      window.localStorage.setItem(BRAND.themeStorageKey, preference);
    }
  } catch {
    // Ignore storage access errors
  }
}

export function applyThemeMeta(preference: ThemePreference): void {
  if (typeof document === 'undefined') return;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.content = preference === 'system' ? 'light dark' : preference;
  }
}
