#!/usr/bin/env node
/**
 * Build-time static prerendering for blurrify (Vite + React 19 -> Cloudflare Pages).
 *
 * For every route in src/seo/routes.ts:
 *   1. Renders full semantic HTML inside <div id="root"> via React renderToString.
 *   2. Injects route-specific <title>, <meta>, canonical, OpenGraph, Twitter, and JSON-LD.
 *   3. Emits dist/index.html (for /) and dist/<slug>/index.html (for subroutes).
 *   4. Synchronizes dist/sitemap.xml, dist/robots.txt, dist/llms.txt, and dist/llms-full.txt
 *      with VITE_SITE_URL (defaulting to https://blurrify.pages.dev).
 *   5. Refreshes the MD5 precache revision of index.html in dist/sw.js.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const DEFAULT_SITE_URL = 'https://blurrify.pages.dev';
const SITE_URL = (process.env.VITE_SITE_URL || DEFAULT_SITE_URL)
  .trim()
  .replace(/\/+$/, '');

const SEO_HEAD_RE =
  /<!--\s*SEO_HEAD_START\s*-->[\s\S]*?<!--\s*SEO_HEAD_END\s*-->/;
const ROOT_DIV_RE = /<div id="root"><\/div>/;

function buildSitemapXml(routes, siteUrl) {
  const lastmod = new Date().toISOString().slice(0, 10);
  const entries = routes
    .map((route) => {
      const loc =
        route.path === '/' ? `${siteUrl}/` : `${siteUrl}${route.path}`;
      return [
        '  <url>',
        `    <loc>${loc}</loc>`,
        `    <lastmod>${lastmod}</lastmod>`,
        `    <changefreq>${route.changefreq}</changefreq>`,
        `    <priority>${route.priority.toFixed(2).replace(/0$/, '')}</priority>`,
        '  </url>',
      ].join('\n');
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    entries,
    '</urlset>',
    '',
  ].join('\n');
}

function rewriteSiteUrlInTextFile(distPath, siteUrl) {
  if (!fs.existsSync(distPath)) return;
  if (siteUrl === DEFAULT_SITE_URL) return;
  const original = fs.readFileSync(distPath, 'utf8');
  const updated = original.replaceAll(DEFAULT_SITE_URL, siteUrl);
  fs.writeFileSync(distPath, updated, 'utf8');
}

function updateServiceWorkerIndexRevision(swPath, indexHtmlBuffer) {
  if (!fs.existsSync(swPath)) return;
  const swText = fs.readFileSync(swPath, 'utf8');
  const md5 = crypto.createHash('md5').update(indexHtmlBuffer).digest('hex');
  const updated = swText.replace(
    /(\{url:"index\.html",revision:")[a-f0-9]+("\})/,
    `$1${md5}$2`,
  );
  if (updated !== swText) {
    fs.writeFileSync(swPath, updated, 'utf8');
  }
}

async function main() {
  const templatePath = path.join(DIST_DIR, 'index.html');
  if (!fs.existsSync(templatePath)) {
    throw new Error(
      `Missing ${templatePath}. Run "vite build" before prerendering.`,
    );
  }

  const templateHtml = fs.readFileSync(templatePath, 'utf8');
  if (!SEO_HEAD_RE.test(templateHtml)) {
    throw new Error('dist/index.html is missing SEO_HEAD_START / SEO_HEAD_END markers.');
  }
  if (!ROOT_DIV_RE.test(templateHtml)) {
    throw new Error('dist/index.html is missing empty <div id="root"></div> mount.');
  }

  const vite = await createServer({
    root: ROOT_DIR,
    logLevel: 'error',
    server: { middlewareMode: true },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const entry = await vite.ssrLoadModule('/src/entry-server.tsx');
    const routes = entry.getPrerenderRoutes();

    for (const route of routes) {
      const { appHtml, headTags } = entry.renderSeoRoute(route.path, SITE_URL);
      const html = templateHtml
        .replace(
          SEO_HEAD_RE,
          `<!-- SEO_HEAD_START -->\n    ${headTags}\n    <!-- SEO_HEAD_END -->`,
        )
        .replace(ROOT_DIV_RE, `<div id="root">${appHtml}</div>`);

      const outPath =
        route.path === '/'
          ? templatePath
          : path.join(DIST_DIR, route.path.replace(/^\/+/, ''), 'index.html');

      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, html, 'utf8');
      console.log(
        `[prerender] ${route.path} -> ${path.relative(ROOT_DIR, outPath)} (${html.length} bytes)`,
      );
    }

    // Regenerate dist/sitemap.xml from the authoritative route catalog
    const sitemapXml = buildSitemapXml(routes, SITE_URL);
    fs.writeFileSync(path.join(DIST_DIR, 'sitemap.xml'), sitemapXml, 'utf8');

    // Sync SITE_URL across robots.txt and llms*.txt if custom domain override is configured
    rewriteSiteUrlInTextFile(path.join(DIST_DIR, 'robots.txt'), SITE_URL);
    rewriteSiteUrlInTextFile(path.join(DIST_DIR, 'llms.txt'), SITE_URL);
    rewriteSiteUrlInTextFile(path.join(DIST_DIR, 'llms-full.txt'), SITE_URL);

    // Keep Workbox precache revision aligned with prerendered dist/index.html
    const finalIndexBuf = fs.readFileSync(templatePath);
    updateServiceWorkerIndexRevision(path.join(DIST_DIR, 'sw.js'), finalIndexBuf);

    console.log(
      `[prerender] OK: ${routes.length} routes prerendered for ${SITE_URL}`,
    );
  } finally {
    await vite.close();
  }
}

main().catch((err) => {
  console.error('[prerender] FAIL:', err);
  process.exit(1);
});
