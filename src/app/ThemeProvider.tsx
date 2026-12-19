import {
  useCallback,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { BRAND } from '../config/brand';
import {
  applyThemeMeta,
  computeNextThemePreference,
  getSystemColorScheme,
  persistThemePreference,
  readStoredThemePreference,
  resolveTheme,
  type ColorScheme,
  type ThemePreference,
} from '../lib/theme';
import { ThemeContext } from './themeContext';

const THEME_CHANGE_EVENT = 'blurrify:themechange';

function subscribeStoredTheme(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === BRAND.themeStorageKey || event.key === null) {
      onStoreChange();
    }
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(THEME_CHANGE_EVENT, onStoreChange);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(THEME_CHANGE_EVENT, onStoreChange);
  };
}

function subscribeSystemScheme(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  mq.addEventListener('change', onStoreChange);
  return () => {
    mq.removeEventListener('change', onStoreChange);
  };
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const preference = useSyncExternalStore<ThemePreference>(
    subscribeStoredTheme,
    readStoredThemePreference,
    () => 'system',
  );
  const systemScheme = useSyncExternalStore<ColorScheme>(
    subscribeSystemScheme,
    getSystemColorScheme,
    () => 'dark',
  );

  useEffect(() => {
    applyThemeMeta(preference);
  }, [preference]);

  const resolvedTheme = resolveTheme(preference, systemScheme);

  const toggleTheme = useCallback(() => {
    const next = computeNextThemePreference(resolvedTheme, systemScheme);
    persistThemePreference(next);
    applyThemeMeta(next);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
    }
  }, [resolvedTheme, systemScheme]);

  const value = useMemo(
    () => ({ preference, resolvedTheme, systemScheme, toggleTheme }),
    [preference, resolvedTheme, systemScheme, toggleTheme],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
