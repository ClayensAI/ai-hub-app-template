# ai-hub-sdk/ — DO NOT EDIT in this repo

These four files are **synced from `ai-hub-platform`** (the HUB repo).
They are the contract between the bundle and the HUB.

| File | Source on HUB | Purpose |
|---|---|---|
| `protocol.ts` | `src/lib/tier2-sdk/protocol.ts` | Zod schemas + types for the 5 message types + capability maps |
| `ai-hub-sdk.ts` | `src/lib/tier2-sdk/ai-hub-sdk.ts` | `connectToHub({ hubOrigin })` + `buildAiHubApi(port)` |
| `manifest-schema.ts` | `src/lib/zod/manifest.ts` (with `import 'server-only'` stripped) | `ManifestSchema` Zod for local validation before zip |
| `path-safety.ts` | `src/lib/storage/path-safety.ts` (with `import 'server-only'` stripped) | `isUnsafePath` + `ALLOWED_EXTENSIONS` for the package script |

## Direction

Sync is **one-way: HUB → template**. The HUB is the source of truth. Edits
to these files in the template are discarded on the next sync. If the
protocol changes, the change lands first in `ai-hub-platform`, then a
template maintainer pulls the change.

## How to sync

```bash
AI_HUB_PLATFORM_DIR=/path/to/ai-hub-platform npm run sync:sdk
```

The script copies the four files verbatim, strips `import 'server-only'`
from the two Zod files that carry it (the only sanctioned modification),
prepends a generated-file header, and prints the HUB SHA so the sync
commit message can pin it.

## Why these live in `src/`

`protocol.ts` and `ai-hub-sdk.ts` are imported by `src/main.ts` and
ship in the browser bundle Vite produces. `manifest-schema.ts` and
`path-safety.ts` are imported by `scripts/package.mjs` (Node) and are
**not** bundled. Vite only bundles what `src/main.ts` reaches, and
`main.ts` does not import them.

## What is allowed to change manually

Nothing. Run `npm run sync:sdk` to pull a fresh copy.
