#!/usr/bin/env node
// scripts/sync-sdk.mjs
//
// One-way SDK sync: ai-hub-platform → ai-hub-app-template.
//
// Reads 4 source files from a local ai-hub-platform checkout (pointed to by
// $AI_HUB_PLATFORM_DIR), prepends the standard "GENERATED — DO NOT EDIT"
// header, strips `import 'server-only'` (the only sanctioned modification,
// applied to the two Node-side Zod files), and writes the result into
// `src/ai-hub-sdk/`.
//
// Prints the HUB short SHA at the end so the sync commit message can pin it:
//   git commit -m "chore(sdk): sync from ai-hub-platform@<sha>"
//
// Run from the template repo root:
//   AI_HUB_PLATFORM_DIR=/home/aihub-vm-admin/projects/ai-hub-platform \
//     npm run sync:sdk

import { execSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '..')
const targetDir = join(repoRoot, 'src', 'ai-hub-sdk')

const hubDir = process.env.AI_HUB_PLATFORM_DIR
if (!hubDir) {
  console.error('AI_HUB_PLATFORM_DIR is not set.')
  console.error('Point it at a local checkout of ai-hub-platform and retry:')
  console.error('  AI_HUB_PLATFORM_DIR=/path/to/ai-hub-platform npm run sync:sdk')
  process.exit(2)
}
if (!existsSync(join(hubDir, '.git'))) {
  console.error(`AI_HUB_PLATFORM_DIR is not a git repo: ${hubDir}`)
  process.exit(2)
}

const hubSha = execSync('git rev-parse HEAD', { cwd: hubDir, encoding: 'utf8' }).trim()
const hubShortSha = hubSha.slice(0, 7)

/**
 * @typedef {Object} SyncSpec
 * @property {string} source   - Path inside ai-hub-platform.
 * @property {string} target   - Filename inside src/ai-hub-sdk/.
 * @property {boolean} stripServerOnly - Strip first-line `import 'server-only'`.
 */

/** @type {SyncSpec[]} */
const FILES = [
  {
    source: 'src/lib/tier2-sdk/protocol.ts',
    target: 'protocol.ts',
    stripServerOnly: false,
  },
  {
    source: 'src/lib/tier2-sdk/ai-hub-sdk.ts',
    target: 'ai-hub-sdk.ts',
    stripServerOnly: false,
  },
  {
    source: 'src/lib/zod/manifest.ts',
    target: 'manifest-schema.ts',
    stripServerOnly: true,
  },
  {
    source: 'src/lib/storage/path-safety.ts',
    target: 'path-safety.ts',
    stripServerOnly: true,
  },
]

const HEADER_MARKER = '// GENERATED — DO NOT EDIT IN THIS REPO.'

function buildHeader(sourcePath, hasServerOnlyStrip) {
  const lines = [
    '// ─────────────────────────────────────────────────────────────────────────',
    HEADER_MARKER,
    `// Source: ai-hub-platform → ${sourcePath}`,
    '// Sync: `npm run sync:sdk` (requires AI_HUB_PLATFORM_DIR env var pointing',
    '//       to a local checkout of ai-hub-platform).',
    '// Direction is one-way: HUB → template. NEVER edit here — edit at source.',
  ]
  if (hasServerOnlyStrip) {
    lines.push('//')
    lines.push("// NOTE: the source file on the HUB starts with `import 'server-only'`.")
    lines.push('// That line is STRIPPED on sync (the only sanctioned modification).')
    lines.push('// All other content is byte-for-byte identical.')
  }
  lines.push('// ─────────────────────────────────────────────────────────────────────────')
  lines.push('')
  return lines.join('\n')
}

function stripLeadingServerOnly(content) {
  // Drop the first `import 'server-only'` line if it is the first
  // non-empty source line. Tolerates either quote style and a trailing
  // newline / blank line after it.
  const lines = content.split('\n')
  let i = 0
  // Skip leading empty lines
  while (i < lines.length && lines[i].trim() === '') i++
  const SERVER_ONLY = /^import ['"]server-only['"];?\s*$/
  if (i < lines.length && SERVER_ONLY.test(lines[i])) {
    // Remove this line AND a single following blank line if present
    lines.splice(i, 1)
    if (i < lines.length && lines[i].trim() === '') {
      lines.splice(i, 1)
    }
    return lines.join('\n')
  }
  return content
}

let synced = 0
for (const spec of FILES) {
  const srcPath = join(hubDir, spec.source)
  if (!existsSync(srcPath)) {
    console.error(`SOURCE MISSING: ${srcPath}`)
    process.exit(3)
  }
  let content = readFileSync(srcPath, 'utf8')
  if (spec.stripServerOnly) {
    content = stripLeadingServerOnly(content)
  }
  const header = buildHeader(spec.source, spec.stripServerOnly)
  const dest = join(targetDir, spec.target)
  writeFileSync(dest, header + content, 'utf8')
  console.log(`  ✓ ${spec.target}  ←  ${spec.source}${spec.stripServerOnly ? ' (server-only stripped)' : ''}`)
  synced++
}

console.log()
console.log(`Sync done from ai-hub-platform@${hubShortSha} (${synced} files).`)
console.log(`Suggested commit message:`)
console.log(`  chore(sdk): sync from ai-hub-platform@${hubShortSha}`)
