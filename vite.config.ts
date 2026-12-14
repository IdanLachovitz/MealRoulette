import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// base './' keeps the build portable: it works from a local `vite preview`,
// from https://<user>.github.io/<repo>/ and from any other sub-path.
export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // Registered by hand in main.tsx instead of the auto-injected script, so we
      // can poll for updates on an interval — see the comment there for why.
      injectRegister: false,
      includeAssets: ['icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'מה מבשלים השבוע',
        short_name: 'מה מבשלים',
        description: 'תכנון בישולים שבועי עם רולטת בחירה',
        lang: 'he',
        dir: 'rtl',
        start_url: '.',
        scope: '.',
        display: 'standalone',
        orientation: 'portrait',
        // Android paints an installed app's bottom navigation bar (and its
        // splash screen) with this. A manifest has one fixed value, not one
        // per theme, so it's the dark mode's page colour.
        background_color: '#0E0F13',
        // Neither this nor the splash screen can react to light/dark — a
        // manifest has one static value, read once at install/cold-launch,
        // before any of the app's own theme logic runs. White is the neutral
        // choice for that first instant; main.tsx repaints the live status
        // bar to match the resolved theme within a moment of launch, and
        // stays in sync with it (including system-theme changes) from then on.
        theme_color: '#ffffff',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,woff2}'],
        // Supabase responses are never precached — sync owns freshness, not the SW.
        navigateFallback: 'index.html',
        // Push notifications (public/push-sw.js) — kept as a plain file next
        // to sw.js rather than switching the whole worker to injectManifest.
        importScripts: ['push-sw.js'],
        // The fonts (Rubik and the icon font) come from Google Fonts, not the
        // build, so they are cached on first use: without this, a phone that
        // opens the app offline shows icon names as plain words.
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts',
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
        // Without these two, a newly-installed worker sits in "waiting" and
        // never takes over a tab that's already open — it only ever controls
        // the *next* fresh navigation. skipWaiting activates it the moment it
        // finishes installing; clientsClaim then hands it control of every
        // open tab immediately, which is what actually fires the
        // `controllerchange` main.tsx listens for to reload automatically.
        skipWaiting: true,
        clientsClaim: true,
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
