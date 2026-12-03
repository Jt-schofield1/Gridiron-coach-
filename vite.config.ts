import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

// jsPDF's optional html2canvas / dompurify / canvg are never used by the exports; see the stub.
const jspdfOptional = fileURLToPath(new URL('./src/playbook/jspdfOptional.ts', import.meta.url))

export default defineConfig({
  resolve: {
    alias: [{ find: /^(html2canvas|dompurify|canvg)$/, replacement: jspdfOptional }],
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'icon-180.png', 'icon-maskable-512.png'],
      manifest: {
        name: 'Gridiron Coach',
        short_name: 'Gridiron',
        description: 'Playbook, roster, depth chart, 3D play sim and AI film for your program.',
        display: 'standalone',
        orientation: 'any',
        background_color: '#0f172a',
        theme_color: '#0f172a',
        start_url: '/',
        scope: '/',
        // 'any' icons are drawn with their own rounded tile; the maskable one is full-bleed with the ball in
        // the safe circle, so Android's mask never clips it. iPadOS uses the apple-touch-icon (index.html).
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // App shell + code offline. Never precache video or AI models (too big). Detector models are
        // stored by the app itself in Cache Storage (src/film/ai/modelStore.ts) with download progress,
        // size checks and a remove button, so the service worker leaves them alone (no second copy).
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,glb}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: '/index.html',
        // Sign-in pages need the network anyway, and must come from the server so they are NOT
        // cross-origin isolated (vercel.json); the cached shell carries the isolation headers.
        navigateFallbackDenylist: [/^\/signin/, /^\/join\//],
        runtimeCaching: [
          // Models live in Cache Storage via src/film/ai/modelStore.ts, so the service worker keeps no copy.
          { urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/assets/') && url.pathname.endsWith('.wasm'),
            handler: 'CacheFirst', options: { cacheName: 'ai-runtime', expiration: { maxEntries: 4 }, cacheableResponse: { statuses: [200] } } },
        ],
      },
    }),
  ],
  test: { include: ['src/**/*.test.ts'] },
} as never)
