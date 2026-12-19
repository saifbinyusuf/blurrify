import {
  useCallback,
  useEffect,
  useMemo,
  useState,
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

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState<ThemePreference>(() =>
    readStoredThemePreference(),
  );
  const [systemScheme, setSystemScheme] = useState<ColorScheme>(() =>
    getSystemColorScheme(),
  );

  useEffect(() => {
    applyThemeMeta(preference);
  }, [preference]);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => {
      setSystemScheme(event.matches ? 'dark' : 'light');
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === BRAND.themeStorageKey || event.key === null) {
        setPreference(readStoredThemePreference());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const resolvedTheme = resolveTheme(preference, systemScheme);

  const toggleTheme = useCallback(() => {
    const next = computeNextThemePreference(resolvedTheme, systemScheme);
    setPreference(next);
    persistThemePreference(next);
    applyThemeMeta(next);
  }, [resolvedTheme, systemScheme]);

  const value = useMemo(
    () => ({ preference, resolvedTheme, systemScheme, toggleTheme }),
    [preference, resolvedTheme, systemScheme, toggleTheme],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
