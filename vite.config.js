import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { contentPolicy } from './src/security/contentPolicy.js'

/**
 * A link preview needs the picture as a full address. The site's own address
 * comes from SITE_URL, or from the host at build time (Vercel names it in
 * VERCEL_PROJECT_PRODUCTION_URL), so it is never written in the repo. Without
 * either, the preview simply has no picture.
 */
function linkPreview() {
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const site = (process.env.SITE_URL || (vercel ? `https://${vercel}` : '')).replace(/\/$/, '');
  return {
    name: 'documend-link-preview',
    transformIndexHtml: () => (site ? [
      { tag: 'meta', attrs: { property: 'og:url', content: `${site}/` }, injectTo: 'head' },
      { tag: 'meta', attrs: { property: 'og:image', content: `${site}/icons/icon-512.png` }, injectTo: 'head' },
      { tag: 'meta', attrs: { property: 'og:image:width', content: '512' }, injectTo: 'head' },
      { tag: 'meta', attrs: { property: 'og:image:height', content: '512' }, injectTo: 'head' },
      { tag: 'meta', attrs: { property: 'og:image:alt', content: 'The DocuMend logo' }, injectTo: 'head' },
    ] : []),
  };
}

/** The rules of src/security/contentPolicy.js, in the built page only: the dev server needs inline code. */
function pageRules() {
  let rules;
  return {
    name: 'documend-page-rules',
    apply: 'build',
    configResolved({ mode, root }) {
      const env = loadEnv(mode, root, 'VITE_');
      rules = contentPolicy(env.VITE_API_URL || 'http://localhost:4000', env.VITE_FIREBASE_AUTH_DOMAIN);
    },
    // Before anything the page loads, and after the line that names its alphabet.
    transformIndexHtml: (html) => html.replace(/(<meta charset="[^"]+" \/>)/i, `$1\n    <meta http-equiv="Content-Security-Policy" content="${rules}" />`),
  };
}

// https://vite.dev/config/
export default defineConfig({
  // The pages are loaded one by one (src/App.jsx). All icons go in one small file, instead of one file for each.
  build: { rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'icons', test: /lucide-react/ }] } } } },
  plugins: [
    react(),
    linkPreview(),
    pageRules(),
    // Makes DocuMend installable and lets it open with no connection.
    // The service worker is only built for `npm run build`; the dev server
    // stays as it was. Test it with `npm run build` then `npm run preview`.
    VitePWA({
      // The app shows its own "new version" prompt (src/components/PwaStatus.jsx),
      // so nothing reloads under someone who is in the middle of writing.
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        id: '/dashboard', // what an installed app is known by: never change it, or everybody has a second one
        name: 'DocuMend',
        short_name: 'DocuMend',
        description: 'A privacy-first document editor that finds contradictions and gaps on your own device.',
        lang: 'en',
        categories: ['productivity', 'education'],
        start_url: '/dashboard',
        scope: '/',
        display: 'standalone',
        background_color: '#f3eee3',
        theme_color: '#172d26',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
        // In the menu of the icon, with the right mouse button or a long press.
        shortcuts: [
          { name: 'New document', url: '/create-document' },
          { name: 'My documents', url: '/documents' },
          { name: 'Upload', url: '/upload' },
        ].map((shortcut) => ({ ...shortcut, icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] })),
        // Shown when the browser asks whether to install it.
        screenshots: [
          { src: '/screenshots/editor-wide.png', sizes: '1280x800', type: 'image/png', form_factor: 'wide', label: 'The editor with its findings' },
          { src: '/screenshots/dashboard-wide.png', sizes: '1280x800', type: 'image/png', form_factor: 'wide', label: 'The dashboard' },
          { src: '/screenshots/editor-narrow.png', sizes: '390x844', type: 'image/png', form_factor: 'narrow', label: 'The editor on a phone' },
          { src: '/screenshots/dashboard-narrow.png', sizes: '390x844', type: 'image/png', form_factor: 'narrow', label: 'The dashboard on a phone' },
        ],
        // "Open with DocuMend" on a computer: pages/UploadDocument.jsx takes the file.
        file_handlers: [{
          action: '/upload',
          accept: {
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
            'text/plain': ['.txt'],
            'text/markdown': ['.md'],
          },
        }],
      },
      workbox: {
        // Everything the app is made of, including the Rust engine (.wasm),
        // is stored on first visit, so the editor and its checks work offline.
        globPatterns: ['**/*.{js,css,html,svg,png,wasm,webmanifest,woff2}'],
        globIgnores: ['screenshots/**'], // only the browser's install question shows them
        // Default is 2 MiB. The spell-check word list (engine/src/wordlist.txt,
        // ~370k words so ordinary words like "comma" aren't flagged as typos)
        // pushes both the worker bundle and the .wasm past that on its own —
        // raised with room to spare rather than to the exact current size.
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        // Any page address (/editor, /documents…) is the same single-page app.
        navigateFallback: '/index.html',
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // The fonts come from Google. Kept after the first load, so the
            // type does not change when the connection goes.
            urlPattern: ({ url }) => url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com',
            handler: 'CacheFirst',
            options: {
              cacheName: 'documend-fonts',
              expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
})
