import { createContext, useContext } from 'react';
import enMessages from './en.json';

export type MessagesTree = typeof enMessages;

type DotPaths<T> = T extends string
  ? never
  : {
      [K in Extract<keyof T, string>]: T[K] extends string
        ? K
        : `${K}.${DotPaths<T[K]>}`;
    }[Extract<keyof T, string>];

export type MessageKey = DotPaths<MessagesTree>;
export type Locale = 'en';
export type TextDirection = 'ltr' | 'rtl';

export const LOCALE_MESSAGES: Record<Locale, MessagesTree> = {
  en: enMessages,
};

export const LOCALE_DIRECTIONS: Record<Locale, TextDirection> = {
  en: 'ltr',
};

export function resolveMessage(tree: Record<string, unknown>, key: string): string {
  const segments = key.split('.');
  let current: unknown = tree;
  for (const seg of segments) {
    if (current && typeof current === 'object' && seg in current) {
      current = (current as Record<string, unknown>)[seg];
    } else {
      return key;
    }
  }
  return typeof current === 'string' ? current : key;
}

export function formatMessage(
  template: string,
  params?: Record<string, string | number>,
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_match, token: string) =>
    token in params ? String(params[token]) : `{${token}}`,
  );
}

export interface I18nContextValue {
  locale: Locale;
  dir: TextDirection;
  setLocale: (locale: Locale) => void;
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
}

export const I18nContext = createContext<I18nContextValue | null>(null);

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within an I18nProvider');
  }
  return ctx;
}
