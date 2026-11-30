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
        // App shell + code offline. Never precache video or AI models (too big); models use runtime cache.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: '/index.html',
        // Sign-in pages need the network anyway, and must come from the server so they are NOT
        // cross-origin isolated (vercel.json); the cached shell carries the isolation headers.
        navigateFallbackDenylist: [/^\/signin/, /^\/join\//],
        runtimeCaching: [
          { urlPattern: ({ url }) => url.hostname.endsWith('huggingface.co') || url.hostname.endsWith('hf.co'),
            handler: 'CacheFirst', options: { cacheName: 'ai-models', expiration: { maxEntries: 20 } } },
        ],
      },
    }),
  ],
  test: { include: ['src/**/*.test.ts'] },
} as never)
