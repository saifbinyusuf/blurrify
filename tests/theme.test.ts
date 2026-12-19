import { describe, expect, it } from 'vitest';
import { computeNextThemePreference, resolveTheme } from '../src/lib/theme';

describe('theme state transitions', () => {
  it('stores explicit override when toggling away from system scheme', () => {
    expect(computeNextThemePreference('dark', 'dark')).toBe('light');
    expect(computeNextThemePreference('light', 'light')).toBe('dark');
  });

  it('reverts to system when toggling back to match system scheme', () => {
    expect(computeNextThemePreference('light', 'dark')).toBe('system');
    expect(computeNextThemePreference('dark', 'light')).toBe('system');
  });

  it('resolves system preference dynamically and preserves explicit overrides', () => {
    expect(resolveTheme('system', 'dark')).toBe('dark');
    expect(resolveTheme('system', 'light')).toBe('light');
    expect(resolveTheme('light', 'dark')).toBe('light');
    expect(resolveTheme('dark', 'light')).toBe('dark');
  });
});
