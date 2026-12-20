import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

const ORT_RUNTIME_FILES = new Set([
  'ort-wasm-simd-threaded.jspi.wasm',
  'ort-wasm-simd-threaded.jspi.mjs',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.mjs',
]);

const ORT_DIST_DIR = path.resolve(
  import.meta.dirname,
  'node_modules/onnxruntime-web/dist',
);

function createOrtMiddleware() {
  return (
    req: { url?: string },
    res: {
      setHeader: (name: string, value: string) => void;
      statusCode: number;
      end: (chunk?: Buffer) => void;
    },
    next: () => void,
  ) => {
    const reqUrl = req.url?.split('?')[0];
    if (!reqUrl || !reqUrl.startsWith('/ort/')) {
      next();
      return;
    }
    const fileName = reqUrl.slice('/ort/'.length);
    if (!ORT_RUNTIME_FILES.has(fileName)) {
      next();
      return;
    }
    const filePath = path.join(ORT_DIST_DIR, fileName);
    if (!fs.existsSync(filePath)) {
      res.statusCode = 404;
      res.end();
      return;
    }
    const contentType = fileName.endsWith('.wasm')
      ? 'application/wasm'
      : 'text/javascript; charset=utf-8';
    res.setHeader('Content-Type', contentType);
    for (const [headerName, headerValue] of Object.entries(isolationHeaders)) {
      res.setHeader(headerName, headerValue);
    }
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.end(fs.readFileSync(filePath));
  };
}

function ortRuntimeAssetsPlugin(): Plugin {
  return {
    name: 'blurrify-ort-runtime-assets',
    configureServer(server) {
      server.middlewares.use(createOrtMiddleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(createOrtMiddleware());
    },
    generateBundle() {
      for (const fileName of ORT_RUNTIME_FILES) {
        const filePath = path.join(ORT_DIST_DIR, fileName);
        if (!fs.existsSync(filePath)) {
          throw new Error(`Missing ONNX Runtime asset: ${filePath}`);
        }
        this.emitFile({
          type: 'asset',
          fileName: `ort/${fileName}`,
          source: fs.readFileSync(filePath),
        });
      }
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    ortRuntimeAssetsPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        id: '/',
        name: 'blurrify — Local AI Privacy & Modesty Blur',
        short_name: 'blurrify',
        description:
          'Free, zero-signup, 100% client-side AI video and image modesty and privacy blurring. Zero uploads, works offline.',
        lang: 'en',
        dir: 'ltr',
        categories: ['utilities', 'photo', 'video', 'productivity'],
        theme_color: '#090d16',
        background_color: '#090d16',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'icons/maskable-icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        screenshots: [
          {
            src: 'og-image.png',
            sizes: '1200x630',
            type: 'image/png',
            form_factor: 'wide',
            label: 'blurrify Offline AI Video & Image Blur Studio',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,ico,png,svg,json,wasm}'],
        globIgnores: [
          '**/*.onnx',
          'ort/*.wasm',
          'og-image.png',
          'icons/icon-192.png',
          'icons/icon-512.png',
          'icons/maskable-icon-512.png',
        ],
        navigateFallbackDenylist: [
          /^\/(robots\.txt|sitemap\.xml|llms(?:-full)?\.txt|.*\.xml|.*\.txt|\.well-known\/)/,
        ],
        maximumFileSizeToCacheInBytes: 25 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: /\/ort\/ort-wasm-.*\.(wasm|mjs)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'blurrify-ort-runtime-v1',
              expiration: {
                maxEntries: 8,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: /\/sample-demo\.(mp4|jpg)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'blurrify-sample-media-v3',
              expiration: {
                maxEntries: 4,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      'onnxruntime-web/jspi': path.join(ORT_DIST_DIR, 'ort.jspi.min.mjs'),
      'onnxruntime-web/wasm': path.join(ORT_DIST_DIR, 'ort.wasm.min.mjs'),
    },
  },
  optimizeDeps: {
    exclude: ['onnxruntime-web'],
  },
  worker: {
    format: 'es',
  },
  server: {
    headers: isolationHeaders,
  },
  preview: {
    headers: isolationHeaders,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
