#!/usr/bin/env node
// scripts/package.mjs
//
// Validate + zip the Vite build output into a ZIP the HUB will accept.
//
// Pipeline:
//   1. Read manifest.json at the repo root, validate via the local copy of
//      ManifestSchema (Zod). Fail fast with the exact Zod issues on error.
//   2. Assert dist/ exists (run `npm run build` first — `npm run package`
//      chains them).
//   3. Assert dist/<manifest.entry> exists on disk.
//   4. Copy manifest.json → dist/manifest.json (root of the future ZIP).
//   5. Walk dist/ recursively:
//        - reject symlinks
//        - reject paths that fail isUnsafePath
//        - reject extensions outside ALLOWED_EXTENSIONS
//        - accumulate uncompressedTotal + entryCount
//        - enforce caps: ≤ 1000 entries, ≤ 200 MB uncompressed,
//          per-entry ratio ≤ 100
//   5-bis. Refuse key-like strings (secret scan, ADR-030).
//   6. Zip via `archiver` (deflate, Unix-style filenames, no directory entries).
//   7. Post-check: ZIP ≤ 50 MB compressed.
//
// Output: ./bundle-<name>-<appVersion>.zip at the repo root.
//
// Exit codes:
//   0 = success
//   1 = generic failure
//   2 = manifest validation
//   3 = build/dist missing
//   4 = bundle validation (path/symlink/extension/cap)

import archiver from 'archiver'
import {
  createWriteStream,
  lstatSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { ManifestSchema } from '../src/ai-hub-sdk/manifest-schema.ts'
import { ALLOWED_EXTENSIONS, isUnsafePath } from '../src/ai-hub-sdk/path-safety.ts'

const MAX_BUNDLE_BYTES = 50 * 1024 * 1024
const MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024
const MAX_ENTRY_COUNT = 1000
const MAX_RATIO = 100

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '..')
const manifestPath = join(repoRoot, 'manifest.json')
const distDir = join(repoRoot, 'dist')

function fail(code, message) {
  console.error(`ERROR: ${message}`)
  process.exit(code)
}

// ─── 1. Manifest validation ──────────────────────────────────────────────

let manifestRaw
try {
  manifestRaw = readFileSync(manifestPath, 'utf8')
} catch {
  fail(2, `Cannot read manifest.json at ${manifestPath}`)
}

let manifestJson
try {
  manifestJson = JSON.parse(manifestRaw)
} catch (e) {
  fail(2, `manifest.json is not valid JSON: ${e.message}`)
}

const parsed = ManifestSchema.safeParse(manifestJson)
if (!parsed.success) {
  console.error('manifest.json fails ManifestSchema validation:')
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`)
  }
  process.exit(2)
}
const manifest = parsed.data
console.log(`Manifest OK: ${manifest.name} v${manifest.appVersion} (entry=${manifest.entry})`)
console.log(`  capabilities: [${manifest.capabilities.join(', ') || '(none)'}]`)

// ─── 2. dist/ exists ─────────────────────────────────────────────────────

try {
  if (!statSync(distDir).isDirectory()) {
    fail(3, `dist/ exists but is not a directory: ${distDir}`)
  }
} catch {
  fail(3, `dist/ not found at ${distDir} — run \`npm run build\` first (or use \`npm run package\`).`)
}

// ─── 3. Entry file present ───────────────────────────────────────────────

const entryFsPath = join(distDir, manifest.entry)
try {
  if (!statSync(entryFsPath).isFile()) {
    fail(3, `manifest.entry "${manifest.entry}" is not a file in dist/`)
  }
} catch {
  fail(3, `manifest.entry "${manifest.entry}" is missing from dist/ (looked at ${entryFsPath})`)
}

// ─── 3-bis. Entry HTML invariants (CORS-free embedding) ──────────────────
//
// The HUB serves Tier 2 bundles to a sandbox-opaque iframe and DELIBERATELY
// does not ship `Access-Control-Allow-Origin` on the byte route. The bundle
// must therefore embed all JS/CSS INLINE (no `<script src=>` / no
// `<link href="...assets/">`) so the browser never fetches a subresource.
// The Vite plugins `viteSingleFile` (inlines everything) and
// `ai-hub-strip-crossorigin` (defense in depth) handle this at build time.
//
// This guard is the post-build assertion that both plugins did their job.
// Three checks, fail-fast on any miss:
//
//   1. No `crossorigin` attribute remains anywhere (singlefile output has
//      none, and the strip plugin removes any straggler).
//   2. No `<script ... src=...>` in the entry HTML. Every script must be
//      inlined as text content under a bare `<script type="module">`.
//   3. No `<link ... href="...assets/...">` in the entry HTML. Every
//      stylesheet must be inlined as `<style>` content. (External CDN
//      `href`s without `assets/` in the path are allowed — e.g. a maker
//      adding `<link href="https://cdn.fonts/...">` — these get fetched
//      cross-origin by the browser, which is the maker's responsibility,
//      not the HUB's.)
//
// Together these three guarantee: zero subresource fetches against the
// HUB byte route. The bundle runs end-to-end with only the HTML response.

const entryHtml = readFileSync(entryFsPath, 'utf8')

const stragglers = entryHtml.match(/\scrossorigin(="[^"]*")?(?=[\s/>])/g)
if (stragglers) {
  console.error(
    `ERROR: ${stragglers.length} \`crossorigin\` attribute(s) still present in ${manifest.entry}.`,
  )
  console.error(
    'The Vite plugin `ai-hub-strip-crossorigin` should have removed them at build time.',
  )
  console.error('Check vite.config.ts and dist/' + manifest.entry + '. Matches:')
  for (const s of stragglers) console.error(`  -${s}`)
  process.exit(3)
}

const externalScripts = entryHtml.match(/<script\b[^>]*\ssrc\s*=/gi)
if (externalScripts) {
  console.error(
    `ERROR: ${externalScripts.length} <script src=...> tag(s) found in ${manifest.entry}.`,
  )
  console.error('The HUB cannot serve external JS sub-resources to the opaque iframe.')
  console.error(
    'Every <script> must be INLINE (no src=). Check viteSingleFile() config in vite.config.ts.',
  )
  for (const s of externalScripts) console.error(`  ${s}`)
  process.exit(3)
}

const externalStylesheets = entryHtml.match(/<link\b[^>]*\shref\s*=\s*"[^"]*assets\/[^"]*"[^>]*>/gi)
if (externalStylesheets) {
  console.error(
    `ERROR: ${externalStylesheets.length} <link href="...assets/...">  tag(s) found in ${manifest.entry}.`,
  )
  console.error('The HUB cannot serve external CSS sub-resources to the opaque iframe.')
  console.error(
    'Every <link rel="stylesheet"> must become an inline <style>. Check viteSingleFile() config in vite.config.ts.',
  )
  for (const s of externalStylesheets) console.error(`  ${s}`)
  process.exit(3)
}

// ─── 4. Copy manifest into dist/ ─────────────────────────────────────────

writeFileSync(join(distDir, 'manifest.json'), manifestRaw, 'utf8')
console.log('Copied manifest.json into dist/.')

// ─── 5. Walk dist/ recursively, validate every file ──────────────────────

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const ls = lstatSync(full)
    if (ls.isSymbolicLink()) {
      yield { type: 'symlink', full }
      continue
    }
    if (ls.isDirectory()) {
      yield* walk(full)
      continue
    }
    if (ls.isFile()) {
      yield { type: 'file', full, size: ls.size }
    }
  }
}

const files = []
let entryCount = 0
let uncompressedTotal = 0

for (const item of walk(distDir)) {
  if (item.type === 'symlink') {
    const rel = relative(distDir, item.full).split(sep).join('/')
    fail(4, `Symlink forbidden in dist/: ${rel}`)
  }
  entryCount++
  if (entryCount > MAX_ENTRY_COUNT) {
    fail(4, `Too many entries (> ${MAX_ENTRY_COUNT}).`)
  }
  uncompressedTotal += item.size
  if (uncompressedTotal > MAX_UNCOMPRESSED_BYTES) {
    fail(
      4,
      `Uncompressed total exceeds ${MAX_UNCOMPRESSED_BYTES} bytes (currently ${uncompressedTotal}).`,
    )
  }
  const rel = relative(distDir, item.full).split(sep).join('/')
  if (isUnsafePath(rel)) {
    fail(4, `Unsafe path inside dist/: ${rel}`)
  }
  const dot = rel.lastIndexOf('.')
  const ext = dot >= 0 ? rel.slice(dot).toLowerCase() : ''
  if (!ext || !ALLOWED_EXTENSIONS.has(ext)) {
    fail(4, `Extension not allowed for ${rel} (ext="${ext}"). Allowed: ${[...ALLOWED_EXTENSIONS].sort().join(', ')}`)
  }
  files.push({ rel, full: item.full, size: item.size })
}

console.log(`Walked dist/: ${entryCount} entries, ${uncompressedTotal} uncompressed bytes.`)

// ─── 5-bis. Secret scan ──────────────────────────────────────────────────
//
// Everything in the bundle is readable by every user of the app. A key
// written in the code (an Azure Function `?code=`, a Power Automate flow
// `sig=`, an API key, a bearer token) leaks the moment the app is
// published. Private services are called through the HUB relay instead:
// `aiHub.callBackend({ backend: 'name' })`, keys stored on the HUB
// (ADR-030). This scan is a safety net, not a guarantee.
//
// False positive? Re-run with AIHUB_ALLOW_SECRET_LOOKALIKES=1 after checking
// the match is not a real key.

const TEXT_EXTENSIONS = new Set(['.html', '.htm', '.js', '.mjs', '.css', '.json', '.txt', '.md', '.map', '.webmanifest', '.svg'])
const SECRET_PATTERNS = [
  ['URL key parameter (sig/code/key/token)', /[?&](?:sig|code|key|apikey|api-key|api_key|token|access_token|client_secret|subscription-key)=[A-Za-z0-9%_\-.~+/]{16,}/i],
  ['Azure Functions key header', /x-functions-key["'`]?\s*[:,=]\s*["'`][A-Za-z0-9_\-=]{20,}/i],
  ['API key header', /(?:api-key|apikey|ocp-apim-subscription-key)["'`]?\s*[:,=]\s*["'`][A-Za-z0-9_\-]{20,}/i],
  ['Bearer JWT', /Bearer\s+eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}/],
  ['Storage connection string', /AccountKey=[A-Za-z0-9+/=]{20,}/],
  ['SAS signature', /[?&]sig=[A-Za-z0-9%+/=]{20,}/],
  ['Private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
]

if (process.env.AIHUB_ALLOW_SECRET_LOOKALIKES === '1') {
  console.warn('WARNING: secret scan SKIPPED (AIHUB_ALLOW_SECRET_LOOKALIKES=1). Check the bundle by hand.')
} else {
  const hits = []
  for (const f of files) {
    const dot = f.rel.lastIndexOf('.')
    if (!TEXT_EXTENSIONS.has(dot >= 0 ? f.rel.slice(dot).toLowerCase() : '')) continue
    const text = readFileSync(f.full, 'utf8')
    for (const [label, re] of SECRET_PATTERNS) {
      const m = re.exec(text)
      // Never print any part of the value: label, file and position only.
      if (m) hits.push(`${f.rel}: ${label} (at character ${m.index})`)
    }
  }
  if (hits.length > 0) {
    console.error('ERROR: the bundle looks like it contains a secret. Anything in the bundle is readable by every user.')
    for (const h of hits) console.error(`  - ${h}`)
    console.error('Call private services through the HUB instead: aiHub.callBackend (see README, "Calling a private service").')
    console.error('If this is a false positive, re-run with AIHUB_ALLOW_SECRET_LOOKALIKES=1.')
    process.exit(4)
  }
  console.log('Secret scan: no key-like strings found.')
}

// ─── 6. Zip ──────────────────────────────────────────────────────────────

const zipName = `bundle-${manifest.name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/(^-|-$)/g, '')}-${manifest.appVersion}.zip`
const zipPath = join(repoRoot, zipName)
// Remove any prior artifact so we never zip-of-zip.
try {
  unlinkSync(zipPath)
} catch {
  // Not present — fine.
}

await new Promise((resolveZip, rejectZip) => {
  const output = createWriteStream(zipPath)
  const archive = archiver('zip', { zlib: { level: 9 } })

  output.on('close', () => resolveZip())
  output.on('error', rejectZip)
  archive.on('warning', (err) => {
    if (err.code === 'ENOENT') console.warn(`archiver warning: ${err.message}`)
    else rejectZip(err)
  })
  archive.on('error', rejectZip)

  archive.pipe(output)

  // Always-fixed Unix-style separators. archiver handles the ZIP-internal
  // path verbatim, so we pre-normalize.
  for (const f of files) {
    archive.file(f.full, { name: f.rel })
  }

  archive.finalize().catch(rejectZip)
})

// ─── 7. Post-check + ratio audit ─────────────────────────────────────────

const zipStat = statSync(zipPath)
if (zipStat.size > MAX_BUNDLE_BYTES) {
  fail(4, `Final ZIP is ${zipStat.size} bytes — exceeds ${MAX_BUNDLE_BYTES} (50 MB cap).`)
}

if (zipStat.size > 0 && uncompressedTotal / zipStat.size > MAX_RATIO) {
  fail(
    4,
    `Compression ratio ${(uncompressedTotal / zipStat.size).toFixed(1)} exceeds ${MAX_RATIO} — possible bomb.`,
  )
}

console.log()
console.log(`✓ ZIP created: ${zipName}`)
console.log(`  compressed:   ${zipStat.size} bytes`)
console.log(`  uncompressed: ${uncompressedTotal} bytes`)
console.log(`  entries:      ${entryCount}`)
console.log(`  ratio:        ${(uncompressedTotal / Math.max(1, zipStat.size)).toFixed(1)}x`)
console.log()
console.log('Upload this ZIP through the HUB to publish your bundle.')
