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
