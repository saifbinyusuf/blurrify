import { describe, expect, it } from 'vitest';
import { buildHeadMarkup } from '../src/seo/head';
import {
  SEO_ROUTES,
  findSeoRoute,
  isKnownSeoRoute,
  normalizePathname,
  toAbsoluteUrl,
} from '../src/seo/routes';
import { buildStructuredDataGraph } from '../src/seo/structuredData';

describe('SEO route catalog & structured data', () => {
  it('defines unique paths, titles, descriptions, and H1s for every route', () => {
    const paths = new Set<string>();
    const titles = new Set<string>();
    const descriptions = new Set<string>();

    for (const route of SEO_ROUTES) {
      expect(route.path.startsWith('/')).toBe(true);
      expect(paths.has(route.path)).toBe(false);
      paths.add(route.path);

      expect(route.title.length).toBeGreaterThanOrEqual(30);
      expect(route.title.length).toBeLessThanOrEqual(85);
      expect(titles.has(route.title)).toBe(false);
      titles.add(route.title);

      expect(route.description.length).toBeGreaterThanOrEqual(110);
      expect(route.description.length).toBeLessThanOrEqual(175);
      expect(descriptions.has(route.description)).toBe(false);
      descriptions.add(route.description);

      expect(route.h1.length).toBeGreaterThan(15);
      expect(route.faqs.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('normalizes trailing slashes, duplicate slashes, and query strings cleanly', () => {
    expect(normalizePathname('/')).toBe('/');
    expect(normalizePathname('/blur-faces-in-video/')).toBe('/blur-faces-in-video');
    expect(normalizePathname('/blur-women-in-video/?utm=test#faq')).toBe(
      '/blur-women-in-video',
    );
    expect(normalizePathname('//compare///')).toBe('/compare');
    expect(isKnownSeoRoute('/blur-awrah-nsfw-video/')).toBe(true);
    expect(isKnownSeoRoute('/does-not-exist')).toBe(false);
    expect(findSeoRoute('/does-not-exist').path).toBe('/');
  });

  it('builds absolute canonical URLs cleanly with custom siteUrl overrides', () => {
    expect(toAbsoluteUrl('/', 'https://blurrify.pages.dev/')).toBe(
      'https://blurrify.pages.dev/',
    );
    expect(toAbsoluteUrl('/compare', 'https://blurrify.app/')).toBe(
      'https://blurrify.app/compare',
    );
  });

  it('generates valid Schema.org @graph with WebApplication, BreadcrumbList, and FAQPage', () => {
    const siteUrl = 'https://blurrify.pages.dev';

    for (const route of SEO_ROUTES) {
      const graphDoc = buildStructuredDataGraph(route, siteUrl);
      expect(graphDoc['@context']).toBe('https://schema.org');
      const graph = graphDoc['@graph'] as Array<Record<string, unknown>>;
      expect(Array.isArray(graph)).toBe(true);

      const appNode = graph.find(
        (n) =>
          Array.isArray(n['@type']) &&
          n['@type'].includes('WebApplication') &&
          n['@type'].includes('SoftwareApplication'),
      );
      expect(appNode).toBeDefined();
      expect(appNode?.isAccessibleForFree).toBe(true);

      const faqNode = graph.find((n) => n['@type'] === 'FAQPage');
      expect(faqNode).toBeDefined();
      expect(
        (faqNode?.mainEntity as Array<Record<string, unknown>>).length,
      ).toBe(route.faqs.length);

      const breadcrumbNode = graph.find((n) => n['@type'] === 'BreadcrumbList');
      if (route.path === '/') {
        expect(breadcrumbNode).toBeUndefined();
      } else {
        expect(breadcrumbNode).toBeDefined();
      }
    }
  });

  it('emits complete canonical, OpenGraph, Twitter, and JSON-LD head markup', () => {
    const route = findSeoRoute('/blur-faces-in-video');
    const markup = buildHeadMarkup(route, 'https://blurrify.pages.dev');

    expect(markup).toContain(
      '<link rel="canonical" href="https://blurrify.pages.dev/blur-faces-in-video" />',
    );
    expect(markup).toContain(
      '<meta property="og:image" content="https://blurrify.pages.dev/og-image.png" />',
    );
    expect(markup).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(markup).toContain('<script id="blurrify-jsonld" type="application/ld+json">');
    expect(markup).not.toContain('</script><script');
  });
});
