import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  // GitHub Pages serves the app under /<repo>/; the deploy workflow sets BASE_PATH
  base: process.env.BASE_PATH ?? '/',
  server: {
    port: 5173,
    // backend for video -> MIDI
    proxy: { '/api': 'http://localhost:8010' },
  },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Hellkey',
        short_name: 'Hellkey',
        description: 'Klavier üben mit fallenden Noten und MIDI-Keyboard',
        lang: 'de',
        display: 'standalone',
        background_color: '#0d0f13',
        theme_color: '#14171d',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // app shell and the example song are cached at install, so the app starts offline
        globPatterns: ['**/*.{js,css,html,png}', 'samples/test-c-major.mid'],
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            // piano samples are loaded on the first start and kept for offline use
            urlPattern: /^https:\/\/tonejs\.github\.io\/audio\/salamander\//,
            handler: 'CacheFirst',
            options: { cacheName: 'piano-samples', expiration: { maxEntries: 60 }, cacheableResponse: { statuses: [0, 200] } },
          },
        ],
      },
    }),
  ],
})
