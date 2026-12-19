import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import { App } from './app/App';
import { ThemeProvider } from './app/ThemeProvider';
import { BRAND } from './config/brand';
import { I18nProvider } from './i18n/I18nProvider';
import { buildHeadMarkup } from './seo/head';
import { findSeoRoute, SEO_ROUTES, toAbsoluteUrl, type SeoRoute } from './seo/routes';

export interface PrerenderedRoute {
  readonly route: SeoRoute;
  readonly appHtml: string;
  readonly headTags: string;
  readonly canonicalUrl: string;
}

export function getPrerenderRoutes(): readonly SeoRoute[] {
  return SEO_ROUTES;
}

export function renderSeoRoute(
  pathname: string,
  siteUrl: string = BRAND.siteUrl,
): PrerenderedRoute {
  const route = findSeoRoute(pathname);
  const appHtml = renderToString(
    <StrictMode>
      <I18nProvider>
        <ThemeProvider>
          <App initialPath={route.path} />
        </ThemeProvider>
      </I18nProvider>
    </StrictMode>,
  );

  return {
    route,
    appHtml,
    headTags: buildHeadMarkup(route, siteUrl),
    canonicalUrl: toAbsoluteUrl(route.path, siteUrl),
  };
}
