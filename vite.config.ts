import { defineConfig, type Plugin } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

/**
 * ─────────────────────────────────────────────────────────────────────────
 * Tier 2 bundle build configuration — designed for the HUB's opaque iframe.
 *
 * Three constraints, each load-bearing for the bundle to actually run
 * inside the HUB's `sandbox="allow-scripts"` iframe (ADR-010):
 *
 *  1. `base: './'`           → produced URLs are RELATIVE so they resolve
 *                              correctly under `/apps/<slug>/<path>`.
 *
 *  2. `viteSingleFile()`     → inline EVERY JS/CSS asset into index.html so
 *                              the bundle is a single document with NO
 *                              subresource fetches at all. This is the
 *                              structural fix for the modules-ES CORS gap:
 *                              `<script type="module" src="...">` is fetched
 *                              in CORS mode by spec (independent of the
 *                              `crossorigin` attribute), which requires
 *                              `Access-Control-Allow-Origin` on the
 *                              response. The HUB deliberately does NOT ship
 *                              ACAO (chain #24-bis: CORP-only override,
 *                              ACAO:null is too broad / ACAO:* on an
 *                              authenticated route is the authenticated-
 *                              CORS-leak anti-pattern). Removing the fetch
 *                              entirely (`<script type="module">CODE</script>`
 *                              inline → no `src` → spec-guaranteed no fetch)
 *                              dissolves the whole class of cross-origin
 *                              negotiation. Bundle works behind any
 *                              embedding model (opaque, dedicated subdomain,
 *                              same-origin).
 *
 *  3. `stripCrossoriginAttribute()` (below)
 *                            → defense in depth. With singlefile in front,
 *                              Vite emits no <script src=...> / <link
 *                              href=assets/...> at all, so there is no
 *                              `crossorigin` attribute to strip. The plugin
 *                              still runs as a guard: if a maker adds an
 *                              external asset (e.g. a CDN font), or a
 *                              future Vite version regresses singlefile,
 *                              the strip catches the regression. Coût zéro.
 *
 * If a future Tier 2 needs code splitting / dynamic imports (large SPA),
 * the right move is to talk about a dedicated-subdomain embedding model
 * (ADR-010 alternative B), NOT to disable singlefile in this template.
 *
 * Sourcemaps are disabled in production builds because singlefile would
 * either inline a 240 KB blob into index.html or emit a separate .map
 * the HUB serves anyway. Devs can re-enable with `--sourcemap` for local
 * debugging if needed.
 * ─────────────────────────────────────────────────────────────────────────
 */

/**
 * Strip Vite's auto-injected `crossorigin` attribute from every emitted
 * <script>, <link rel="modulepreload">, and <link rel="stylesheet"> tag
 * in index.html.
 *
 * WHY THIS EXISTS (kept as DEFENSE IN DEPTH alongside viteSingleFile):
 *
 * With singlefile inlining every asset, Vite emits no tag carrying
 * `src=` / `href=assets/`, so there is no `crossorigin` attribute on
 * disk to strip — this plugin's regex matches nothing in normal output.
 * It is retained because:
 *
 *   - A maker might add a manual `<link href="https://cdn..." crossorigin>`
 *     in index.html. We strip it for consistency with the HUB's no-CORS
 *     serving policy (even if the CDN tag will work fine, the maker may
 *     copy that pattern to an HUB-served asset).
 *
 *   - A future Vite/singlefile interaction might regress and emit
 *     `crossorigin` again. The strip catches the regression before the
 *     post-build guard in scripts/package.mjs fires.
 *
 * The four Vite-injected forms the regex covers (from
 * node_modules/vite/dist/node/chunks/dep-*.js lines ~36646–36770) —
 * none of which appear in a singlefile build, but documented for
 * completeness:
 *
 *   1. <script type="module" crossorigin src="...">
 *   2. <link rel="stylesheet" crossorigin href="...">
 *   3. <link rel="modulepreload" crossorigin href="...">
 *   4. Preload-generation pathway (same shape as #3)
 *
 * Regex anatomy:
 *   /\scrossorigin(="[^"]*")?(?=[\s/>])/g
 *
 *   - `\s` (leading) : preceded by whitespace (avoid data-* false matches).
 *   - `crossorigin`  : exact.
 *   - `(="[^"]*")?`  : optional `="anonymous"` / `="use-credentials"`.
 *   - `(?=[\s/>])`   : non-consuming lookahead (next attribute or tag end).
 *
 * Do NOT remove this plugin OR the singlefile plugin without re-reading
 * the HUB threat-model chain #24 / #24-bis / #24-ter and re-architecting
 * the HUB embedding model.
 */
const CROSSORIGIN_ATTR_RE = /\scrossorigin(="[^"]*")?(?=[\s/>])/g

function stripCrossoriginAttribute(): Plugin {
  return {
    name: 'ai-hub-strip-crossorigin',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        return html.replace(CROSSORIGIN_ATTR_RE, '')
      },
    },
  }
}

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
  // With singlefile inlining, there are no external assets to resolve, but
  // `base: './'` is still respected for any public/ files the maker adds.
  // Do not change.
  base: './',
  plugins: [
    // ORDER MATTERS: singlefile runs FIRST (it transforms the HTML to
    // inline assets), strip-crossorigin runs AFTER as defense in depth.
    // Vite invokes plugins in declaration order for `enforce:'post'`
    // hooks, and singlefile uses `enforce:'post'` too — declaring it
    // first here is sufficient to guarantee ordering (both also use the
    // `transformIndexHtml` hook so ordering matters).
    viteSingleFile({
      // Default true: forces base:'./', cssCodeSplit:false,
      // inlineDynamicImports:true, assetsDir:''. Aligned with our intent.
      useRecommendedBuildConfig: true,
      // Default false: keeps Vite's runtime module loader (a small bundle
      // of JS that resolves chunk imports at runtime). With everything
      // inlined and zero chunks, the loader is dead code — strip it to
      // shave ~1 KB from the HTML.
      removeViteModuleLoader: true,
      // Default true: deletes the original asset files from dist/ after
      // inlining them. We want this — the ZIP should be `manifest.json`
      // + `index.html` only.
      deleteInlinedFiles: true,
    }),
    stripCrossoriginAttribute(),
  ],
  build: {
    outDir: 'dist',
    // Sourcemaps disabled in production builds. The singlefile plugin
    // documents that sourcemaps are useless post-inlining (the source
    // map would either bloat index.html or emit a separate .map the
    // HUB serves anyway — neither is useful for debugging a bundle
    // that lives inside an opaque iframe).
    //
    // Re-enable for local debugging with: `vite build --sourcemap`.
    sourcemap: false,
    target: 'es2022',
    emptyOutDir: true,
  },
})
