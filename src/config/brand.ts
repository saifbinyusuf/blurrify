const DEFAULT_SITE_URL = 'https://blurrify.pages.dev';

function resolveSiteUrl(): string {
  const envUrl =
    typeof import.meta !== 'undefined' &&
    typeof import.meta.env !== 'undefined' &&
    typeof import.meta.env.VITE_SITE_URL === 'string'
      ? import.meta.env.VITE_SITE_URL.trim()
      : '';
  const raw = envUrl || DEFAULT_SITE_URL;
  return raw.replace(/\/+$/, '');
}

export const BRAND = {
  name: 'blurrify',
  displayName: 'blurrify',
  slug: 'blurrify',
  version: '0.1.0',
  license: 'MIT',
  licenseUrl: 'https://opensource.org/licenses/MIT',
  siteUrl: resolveSiteUrl(),
  defaultSiteUrl: DEFAULT_SITE_URL,
  ogImagePath: '/og-image.png',
  ogImageWidth: 1200,
  ogImageHeight: 630,
  authorName: 'Saifullah Bin Yusuf',
  authorUrl: 'https://github.com/saifbinyusuf',
  themeStorageKey: 'blurrify-color-scheme',
  modelCacheName: 'blurrify-models-v1',
  modelsManifestUrl: '/models-manifest.json',
  hfModelsBaseUrl: 'https://huggingface.co/blurrify/blurrify-models/resolve/main',
  hfModelsRepoUrl: 'https://huggingface.co/blurrify/blurrify-models',
  repoUrl: 'https://github.com/saifbinyusuf/blurrify',
  sameAs: [
    'https://github.com/saifbinyusuf/blurrify',
    'https://huggingface.co/blurrify/blurrify-models',
  ] as readonly string[],
} as const;
