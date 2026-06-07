// ─────────────────────────────────────────────────────────────────────────
// GENERATED — DO NOT EDIT IN THIS REPO.
// Source: ai-hub-platform → src/lib/storage/path-safety.ts
// Sync: `npm run sync:sdk` (requires AI_HUB_PLATFORM_DIR env var).
// Direction is one-way: HUB → template. NEVER edit here — edit at source.
//
// NOTE: the source file on the HUB starts with `import 'server-only'`.
// That line is STRIPPED on sync (the only sanctioned modification).
// All other content is byte-for-byte identical.
//
// This module imports `node:path` and is NOT browser-safe. It is used by
// `scripts/package.mjs` (Node) for local manifest + bundle pre-validation
// before the ZIP is uploaded. Vite does not bundle it (main.ts does not
// reach it).
// ─────────────────────────────────────────────────────────────────────────

import path from 'node:path'

/**
 * Path-safety + content-type primitives shared between B3 (upload validation),
 * B4 (serve route), and any future Tier 2 storage code. Extracted from the
 * original `zip-validator.ts` so the serve route reuses the SAME discipline
 * — bug-fix-locality, no copy-paste.
 *
 * All functions are pure (no I/O, no env reads). Colocated test:
 * `path-safety.test.ts`.
 */

/** Subset of ALLOWED_EXTENSIONS that may serve as an iframe document root.
 *  Stricter than the asset whitelist by design — only HTML may be the
 *  manifest.entry. Lives here because both the wrapper page (B4) and any
 *  future direct-serve code need the same check. */
const HTML_SERVABLE_EXTENSIONS = new Set(['.html', '.htm'])

/**
 * Whitelist of file extensions Tier 2 bundles may contain AND that the serve
 * route may serve. Source of truth for both layers. Adding a new type is a
 * deliberate change in this single place — and requires a matching entry in
 * EXTENSION_TO_CONTENT_TYPE below or the entry is unreachable through the
 * route handler (Content-Type would be null → 404).
 */
export const ALLOWED_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.svg',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.txt',
  '.md',
  '.map',
  '.webmanifest',
])

/**
 * Detect path-traversal attempts. Tests each of: literal `..`, leading `/`,
 * leading `\`, embedded `\`, null byte, URL-like `://`. After normalizing
 * `\→/` and collapsing repeated slashes, re-asserts the result has no
 * traversal segment — defense against encoded forms that survive the literal
 * check.
 *
 * Used at upload (B3, every ZIP entry name) AND at service (B4, the URL
 * path AND every ZIP entry name re-walked). Defense-in-depth on both layers.
 */
export function isUnsafePath(name: string): boolean {
  if (
    name.includes('\0') ||
    name.includes('://') ||
    name.includes('..') ||
    name.startsWith('/') ||
    name.startsWith('\\') ||
    name.includes('\\')
  ) {
    return true
  }
  const normalized = name.replace(/\\/g, '/').replace(/\/+/g, '/')
  return normalized.startsWith('../') || normalized.includes('/../') || normalized === '..'
}

const EXTENSION_TO_CONTENT_TYPE: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
}

/**
 * Return the canonical Content-Type for a file's extension, or null if the
 * extension is not whitelisted. The serve route maps null to a 404 (rather
 * than 500) to keep response codes uniform with "not in the bundle".
 *
 * Whitelist-only: do not infer from buffer content. `X-Content-Type-Options:
 * nosniff` (set globally) requires the explicit Content-Type to match the
 * intended interpretation — sniffing is disabled.
 */
export function extensionToContentType(filename: string): string | null {
  const ext = path.extname(filename).toLowerCase()
  return EXTENSION_TO_CONTENT_TYPE[ext] ?? null
}

/**
 * The B4 wrapper page enforces that `manifest.entry` resolves to an HTML
 * document. `.html` and `.htm` ONLY. A `.json` / `.map` / `.js` entry would
 * be loaded as the iframe document root and the browser would render it
 * inline — confusing at best, exploitable at worst (a `.json` entry pointing
 * at a bundle resource expected to be an API response, served as text and
 * mis-interpreted).
 *
 * Stricter than `ALLOWED_EXTENSIONS` because this is the iframe DOCUMENT
 * root. Per-asset paths (CSS, JS, images, etc.) use `ALLOWED_EXTENSIONS` via
 * `extensionToContentType`.
 */
export function isHtmlServableEntry(entry: string): boolean {
  const ext = path.extname(entry).toLowerCase()
  return HTML_SERVABLE_EXTENSIONS.has(ext)
}
