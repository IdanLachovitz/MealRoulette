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
      includeAssets: ['icons/icon-192-v3.png', 'icons/icon-512-v3.png', 'icons/apple-touch-icon-v3.png', 'logo-mark.png'],
      manifest: {
        name: 'בישולי',
        short_name: 'בישולי',
        description: 'תכנון בישולים שבועי עם רולטת בחירה',
        lang: 'he',
        dir: 'rtl',
        start_url: '.',
        scope: '.',
        // Standalone, not full screen: full screen hid the phone's clock,
        // battery and gesture bar, which was tried and turned down. The top
        // bar blends into the wallpaper instead (theme-color, App.tsx).
        display: 'standalone',
        // Turned on its side, a phone gets the desktop layout (device.ts).
        // An app that's already installed keeps the orientation it was installed
        // with until Chrome updates it (about://webapks on the phone asks for it
        // sooner): the page can't change it, as screen.orientation.lock is refused
        // outside full screen.
        orientation: 'any',
        // The splash screen's colour.
        background_color: '#0E0F13',
        // Chrome paints an installed app's bottom navigation bar with this,
        // one fixed colour that the page can't change while it runs (it was
        // '#ffffff' once, and a phone screenshot measured the bar at exactly
        // that). Dark, so it's seamless in dark mode and a thin plain strip in
        // light mode. A fade from the page into it was tried and dropped: in
        // light mode it read as a dark band twice the bar's height. The status
        // bar at the top follows the wallpaper live instead (App.tsx).
        theme_color: '#0E0F13',
        // A new icon gets new file names (-v2, -v3, …), not just new bytes
        // under the old ones. Chrome refreshes an installed app's home-screen
        // icon on its own only when it notices the manifest changed, on a
        // launch, about once a day; a changed icon URL makes the change plain
        // in the manifest itself, and no cache anywhere can hand back the old
        // picture under a name it has never seen.
        icons: [
          { src: 'icons/icon-192-v3.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512-v3.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512-maskable-v3.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // The plates' foods too (28 small cut-outs), so the roulette's plate
        // has its food offline from the start.
        globPatterns: ['**/*.{js,css,html,png,svg,woff2}', 'plate-foods/*.webp'],
        // Supabase responses are never precached — sync owns freshness, not the SW.
        navigateFallback: 'index.html',
        // Push notifications (public/push-sw.js) — kept as a plain file next
        // to sw.js rather than switching the whole worker to injectManifest.
        importScripts: ['push-sw.js'],
        // The fonts (Rubik and the icon font) come from Google Fonts, not the
        // build, so they are cached on first use: without this, a phone that
        // opens the app offline shows icon names as plain words.
        runtimeCaching: [
          // The dish photos (jpg/webp, not precached: there are a lot of
          // them) are kept after their first load, so the library shows them
          // at once on later visits, offline too.
          {
            urlPattern: ({ url }) => /\/dish-photos(-real)?\//.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              // Bumped when the bundled photos are replaced under the same
              // names (v2: the starter dishes' AI photos redone with
              // Cloudflare FLUX.2), so phones fetch the new ones; main.tsx
              // deletes the old cache.
              cacheName: 'dish-photos-v2',
              expiration: { maxEntries: 400, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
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
    // Tests never touch the real backend. Vitest reads .env like the app does,
    // so on a computer with the keys in it the wizard's tests called the live
    // AI function: slow, against its quota, and failing without a network.
    env: { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' },
  },
})
