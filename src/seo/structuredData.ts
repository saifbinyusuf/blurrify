import { BRAND } from '../config/brand';
import { SEO_ROUTES, toAbsoluteUrl, type SeoRoute } from './routes';

export function buildStructuredDataGraph(
  route: SeoRoute,
  siteUrl: string = BRAND.siteUrl,
): Record<string, unknown> {
  const base = siteUrl.replace(/\/+$/, '');
  const pageUrl = toAbsoluteUrl(route.path, base);
  const ogImageUrl = `${base}${BRAND.ogImagePath}`;
  const orgId = `${base}/#organization`;
  const websiteId = `${base}/#website`;
  const appId = `${base}/#webapp`;

  const graph: Record<string, unknown>[] = [
    {
      '@type': 'Organization',
      '@id': orgId,
      name: BRAND.displayName,
      url: `${base}/`,
      logo: {
        '@type': 'ImageObject',
        url: `${base}/icons/icon-512.png`,
        width: 512,
        height: 512,
      },
      founder: {
        '@type': 'Person',
        name: BRAND.authorName,
        url: BRAND.authorUrl,
      },
      sameAs: [...BRAND.sameAs],
    },
    {
      '@type': 'WebSite',
      '@id': websiteId,
      name: `${BRAND.displayName} — Local AI Privacy & Modesty Blur`,
      alternateName: BRAND.name,
      url: `${base}/`,
      inLanguage: 'en',
      publisher: { '@id': orgId },
    },
    {
      '@type': ['WebApplication', 'SoftwareApplication'],
      '@id': appId,
      name: BRAND.displayName,
      alternateName: 'blurrify Local AI Privacy & Modesty Blur',
      url: `${base}/`,
      applicationCategory: 'MultimediaApplication',
      applicationSubCategory: 'Video & Image Privacy Redaction',
      operatingSystem: 'Any (Chrome 113+, Edge 113+, Firefox 130+, Safari 26+)',
      browserRequirements:
        'Requires WebAssembly; WebGPU and WebCodecs recommended for full local video export.',
      softwareVersion: BRAND.version,
      isAccessibleForFree: true,
      license: BRAND.licenseUrl,
      codeRepository: BRAND.repoUrl,
      image: ogImageUrl,
      screenshot: ogImageUrl,
      author: { '@id': orgId },
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
      featureList: [
        '100% client-side AI video and image blurring with zero uploads',
        'Blur Women (faces and full bodies) automatically',
        'Blur NSFW / Awrah with optional hair, arms, legs, and face coverage',
        'Blur Men (faces and full bodies) automatically',
        'Blur All Faces for quick privacy anonymization',
        'Instant preview with Soft Blur, Pixelate, Solid Black, and per-person overrides',
        'MP4 and WebM video export with original audio or mute option',
        'Batch JPG, PNG, and WebP photo blurring with local .ZIP export',
        'Installable offline PWA that works without internet after setup',
      ],
    },
  ];

  const pageNode: Record<string, unknown> = {
    '@type': route.kind === 'guide' ? 'TechArticle' : 'WebPage',
    '@id': `${pageUrl}#webpage`,
    url: pageUrl,
    name: route.title,
    headline: route.h1,
    description: route.description,
    inLanguage: 'en',
    isPartOf: { '@id': websiteId },
    about: { '@id': appId },
    primaryImageOfPage: {
      '@type': 'ImageObject',
      url: ogImageUrl,
      width: BRAND.ogImageWidth,
      height: BRAND.ogImageHeight,
    },
  };

  if (route.kind === 'guide') {
    pageNode.author = {
      '@type': 'Person',
      name: BRAND.authorName,
      url: BRAND.authorUrl,
    };
    pageNode.publisher = { '@id': orgId };
  }

  graph.push(pageNode);

  if (route.path !== '/') {
    graph.push({
      '@type': 'BreadcrumbList',
      '@id': `${pageUrl}#breadcrumb`,
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: 'blurrify',
          item: `${base}/`,
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: route.breadcrumbLabel,
          item: pageUrl,
        },
      ],
    });
  } else {
    graph.push({
      '@type': 'ItemList',
      '@id': `${base}/#presets`,
      name: 'blurrify AI Privacy & Modesty Tools',
      itemListElement: SEO_ROUTES.filter((item) => item.kind === 'tool').map(
        (toolRoute, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name: toolRoute.breadcrumbLabel,
          url: toAbsoluteUrl(toolRoute.path, base),
        }),
      ),
    });
  }

  if (route.faqs.length > 0) {
    graph.push({
      '@type': 'FAQPage',
      '@id': `${pageUrl}#faq`,
      mainEntity: route.faqs.map((faq) => ({
        '@type': 'Question',
        name: faq.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: faq.answer,
        },
      })),
    });
  }

  return {
    '@context': 'https://schema.org',
    '@graph': graph,
  };
}
