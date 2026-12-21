// ─────────────────────────────────────────────────────────────────────────
// GENERATED — DO NOT EDIT IN THIS REPO.
// Source: ai-hub-platform → src/lib/zod/manifest.ts
// Sync: `npm run sync:sdk` (requires AI_HUB_PLATFORM_DIR env var pointing
//       to a local checkout of ai-hub-platform).
// Direction is one-way: HUB → template. NEVER edit here — edit at source.
//
// NOTE: the source file on the HUB starts with `import 'server-only'`.
// That line is STRIPPED on sync (the only sanctioned modification).
// All other content is byte-for-byte identical.
// ─────────────────────────────────────────────────────────────────────────
import { z } from 'zod'

/**
 * V1 manifest contract for Tier 2 bundles.
 *
 * Source of truth = the HUB (this schema). The `ai-hub-app-template`
 * repository's TypeScript types are derived from this and re-sync is
 * out of scope for B3.
 *
 * `manifestVersion: 1` is a literal to support a future V2 via Zod
 * discriminated union (`z.discriminatedUnion('manifestVersion', [V1, V2])`).
 * V1 ships alone today; the discriminator handle exists so V2 lands without
 * silently changing V1's contract.
 *
 * Path-shape fields (`entry`, `icon`) get a refine that rejects:
 *   - `..` parent traversal
 *   - leading `/` (absolute path)
 *   - URL protocol (`://`)
 *   - backslash (Windows path injection)
 *   - null byte (C-string terminator tricks)
 *
 * The ZIP validator (`src/lib/storage/zip-validator.ts`) applies the same
 * filters to *every* path inside the archive — this `refine` defends against
 * a maliciously-crafted manifest that escapes the ZIP-level check by
 * pointing `entry` at a path the ZIP itself does not contain (e.g. a host
 * resource the eventual serve route might naively resolve).
 */
const SAFE_RELATIVE_PATH = (s: string): boolean =>
  !s.includes('..') &&
  !s.startsWith('/') &&
  !s.includes('://') &&
  !s.includes('\\') &&
  !s.includes('\0')

const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/

export const ManifestSchema = z.object({
  manifestVersion: z.literal(1),
  name: z.string().min(1).max(120),
  description: z.string().min(1).max(2000),
  appVersion: z.string().regex(SEMVER, 'appVersion must be MAJOR.MINOR.PATCH[-prerelease] semver'),
  entry: z
    .string()
    .min(1)
    .max(500)
    .refine(
      SAFE_RELATIVE_PATH,
      'entry must be a safe relative path (no .., no /, no protocol, no \\, no \\0)',
    ),
  icon: z
    .string()
    .min(1)
    .max(500)
    .refine(SAFE_RELATIVE_PATH, 'icon must be a safe relative path')
    .optional(),
  // `backend` (ADR-030): calls to admin-declared private services through the
  // HUB relay. Declaring it grants nothing by itself — an admin must still
  // declare the backend for this app.
  capabilities: z.array(z.enum(['notify', 'theme', 'context', 'download', 'backend'])).default([]),
})

export type Manifest = z.infer<typeof ManifestSchema>
