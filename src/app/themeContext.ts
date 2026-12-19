import { createContext, useContext } from 'react';
import type { ColorScheme, ThemePreference } from '../lib/theme';

export interface ThemeContextValue {
  preference: ThemePreference;
  resolvedTheme: ColorScheme;
  systemScheme: ColorScheme;
  toggleTheme: () => void;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return ctx;
}
