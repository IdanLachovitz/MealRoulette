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
      includeAssets: ['icons/icon-192-v2.png', 'icons/icon-512-v2.png', 'icons/apple-touch-icon-v2.png', 'logo-mark.png'],
      manifest: {
        name: 'מה מבשלים השבוע',
        short_name: 'מה מבשלים',
        description: 'תכנון בישולים שבועי עם רולטת בחירה',
        lang: 'he',
        dir: 'rtl',
        start_url: '.',
        scope: '.',
        // Full screen, so the wallpaper reaches every edge of the phone.
        // Chrome on Android still paints solid bars over an installed app in
        // 'standalone' (the status bar and the gesture bar), and no page code
        // can draw under them. Full screen hides both while the app is open;
        // a swipe from the edge brings them back for a moment. iOS has no full
        // screen for web apps and falls back to standalone, where
        // black-translucent (index.html) already lets the page run under the
        // status bar.
        display: 'fullscreen',
        orientation: 'portrait',
        // The splash screen's colour.
        background_color: '#0E0F13',
        // No theme_color on purpose. Chrome paints an installed app's bottom
        // navigation bar with it, fixed at install: it was '#ffffff', and the
        // bar stayed white in dark mode (measured off a phone screenshot).
        // Without it Chrome falls back to its own bar, which follows the
        // phone's light or dark mode. The status bar at the top doesn't need
        // it: the theme-color meta tags drive that live (see App.tsx).
        // undefined rather than left out, because vite-plugin-pwa fills in
        // its own default for a missing key.
        theme_color: undefined,
        // A new icon gets new file names (-v2, -v3, …), not just new bytes
        // under the old ones. Chrome refreshes an installed app's home-screen
        // icon on its own only when it notices the manifest changed, on a
        // launch, about once a day; a changed icon URL makes the change plain
        // in the manifest itself, and no cache anywhere can hand back the old
        // picture under a name it has never seen.
        icons: [
          { src: 'icons/icon-192-v2.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512-v2.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512-maskable-v2.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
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
