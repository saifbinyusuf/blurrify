import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  I18nContext,
  LOCALE_DIRECTIONS,
  LOCALE_MESSAGES,
  formatMessage,
  resolveMessage,
  type Locale,
  type MessageKey,
} from './context';

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>('en');
  const dir = LOCALE_DIRECTIONS[locale];

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
  }, [locale, dir]);

  const t = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) => {
      const raw = resolveMessage(
        LOCALE_MESSAGES[locale] as unknown as Record<string, unknown>,
        key,
      );
      return formatMessage(raw, params);
    },
    [locale],
  );

  const value = useMemo(
    () => ({ locale, dir, setLocale, t }),
    [locale, dir, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
