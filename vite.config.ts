import { defineConfig } from 'vite'

export default defineConfig({
  // CRITICAL — load-bearing for the HUB's serve route (B4).
  //
  // The HUB serves the bundle from `/apps/<slug>/<path>` and mounts the
  // iframe at `/apps/<slug>/<manifest.entry>`. With `base: './'`, Vite
  // emits relative URLs in the produced `index.html`:
  //   <script src="./assets/index-abc.js">
  // which resolve to `/apps/<slug>/assets/index-abc.js` — exactly where the
  // serve route finds them inside the ZIP.
  //
  // If you change this to an absolute base (e.g. `/`), the produced HTML
  // references `/assets/...` which resolves against the HUB root and
  // returns 404. Do not change.
  base: './',
  build: {
    outDir: 'dist',
    // Sourcemaps are in `ALLOWED_EXTENSIONS` (.map) — keep them in dev/staging.
    // For a smaller production ZIP, set `sourcemap: false`.
    sourcemap: true,
    target: 'es2022',
    emptyOutDir: true,
  },
})
