import { BRAND } from '../config/brand';
import { toAbsoluteUrl, type SeoRoute } from './routes';
import { buildStructuredDataGraph } from './structuredData';

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function serializeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export function buildHeadMarkup(
  route: SeoRoute,
  siteUrl: string = BRAND.siteUrl,
): string {
  const base = siteUrl.replace(/\/+$/, '');
  const canonicalUrl = toAbsoluteUrl(route.path, base);
  const ogImageUrl = `${base}${BRAND.ogImagePath}`;
  const ogType = route.kind === 'guide' ? 'article' : 'website';
  const jsonLd = serializeJsonLd(buildStructuredDataGraph(route, base));

  return [
    `<title>${escapeHtmlText(route.title)}</title>`,
    `<meta name="description" content="${escapeHtmlAttr(route.description)}" />`,
    `<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />`,
    `<link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}" />`,
    `<meta property="og:type" content="${ogType}" />`,
    `<meta property="og:site_name" content="${escapeHtmlAttr(BRAND.displayName)}" />`,
    `<meta property="og:locale" content="en_US" />`,
    `<meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}" />`,
    `<meta property="og:title" content="${escapeHtmlAttr(route.title)}" />`,
    `<meta property="og:description" content="${escapeHtmlAttr(route.description)}" />`,
    `<meta property="og:image" content="${escapeHtmlAttr(ogImageUrl)}" />`,
    `<meta property="og:image:width" content="${BRAND.ogImageWidth}" />`,
    `<meta property="og:image:height" content="${BRAND.ogImageHeight}" />`,
    `<meta property="og:image:alt" content="${escapeHtmlAttr(route.ogAlt)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtmlAttr(route.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtmlAttr(route.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtmlAttr(ogImageUrl)}" />`,
    `<meta name="twitter:image:alt" content="${escapeHtmlAttr(route.ogAlt)}" />`,
    `<script id="blurrify-jsonld" type="application/ld+json">${jsonLd}</script>`,
  ].join('\n    ');
}

function upsertMeta(
  selector: string,
  attrName: 'name' | 'property',
  attrValue: string,
  content: string,
): void {
  let el = document.head.querySelector<HTMLMetaElement>(selector);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, attrValue);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

export function applyClientHead(
  route: SeoRoute,
  siteUrl: string = BRAND.siteUrl,
  titleOverride?: string,
): void {
  if (typeof document === 'undefined') return;
  const base = siteUrl.replace(/\/+$/, '');
  const canonicalUrl = toAbsoluteUrl(route.path, base);
  const ogImageUrl = `${base}${BRAND.ogImagePath}`;

  document.title = titleOverride ?? route.title;

  upsertMeta('meta[name="description"]', 'name', 'description', route.description);
  upsertMeta(
    'meta[property="og:type"]',
    'property',
    'og:type',
    route.kind === 'guide' ? 'article' : 'website',
  );
  upsertMeta('meta[property="og:url"]', 'property', 'og:url', canonicalUrl);
  upsertMeta('meta[property="og:title"]', 'property', 'og:title', route.title);
  upsertMeta(
    'meta[property="og:description"]',
    'property',
    'og:description',
    route.description,
  );
  upsertMeta('meta[property="og:image"]', 'property', 'og:image', ogImageUrl);
  upsertMeta('meta[property="og:image:alt"]', 'property', 'og:image:alt', route.ogAlt);
  upsertMeta('meta[name="twitter:title"]', 'name', 'twitter:title', route.title);
  upsertMeta(
    'meta[name="twitter:description"]',
    'name',
    'twitter:description',
    route.description,
  );
  upsertMeta('meta[name="twitter:image"]', 'name', 'twitter:image', ogImageUrl);
  upsertMeta('meta[name="twitter:image:alt"]', 'name', 'twitter:image:alt', route.ogAlt);

  let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement('link');
    canonical.setAttribute('rel', 'canonical');
    document.head.appendChild(canonical);
  }
  canonical.setAttribute('href', canonicalUrl);

  const jsonLdText = serializeJsonLd(buildStructuredDataGraph(route, base));
  let scriptEl = document.getElementById('blurrify-jsonld');
  if (!scriptEl) {
    scriptEl = document.createElement('script');
    scriptEl.id = 'blurrify-jsonld';
    scriptEl.setAttribute('type', 'application/ld+json');
    document.head.appendChild(scriptEl);
  }
  scriptEl.textContent = jsonLdText;
}
