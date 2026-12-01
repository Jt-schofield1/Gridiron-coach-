import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'icon-180.png'],
      manifest: {
        name: 'Gridiron Coach',
        short_name: 'Gridiron',
        description: 'Playbook, roster, depth chart, 3D play sim and AI film for your program.',
        display: 'standalone',
        orientation: 'any',
        background_color: '#0f172a',
        theme_color: '#0f172a',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: {
        // App shell + code offline. Never precache video or AI models (too big). Detector models are
        // stored by the app itself in Cache Storage (src/film/ai/modelStore.ts) with download progress,
        // size checks and a remove button, so the service worker leaves them alone (no second copy).
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: '/index.html',
        // The onnxruntime WASM runtime (~20 MB, too big to precache) is kept after first use so a
        // stored model can still run with no network.
        runtimeCaching: [
          { urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.endsWith('.wasm'),
            handler: 'CacheFirst', options: { cacheName: 'ort-runtime', expiration: { maxEntries: 4 } } },
        ],
      },
    }),
  ],
  test: { include: ['src/**/*.test.ts'] },
} as never)
