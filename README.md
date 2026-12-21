# ai-hub-app-template

Template Vite + TypeScript pour construire une **app Tier 2** sur AI HUB
Clayens. Forke ce repo, code ton app, packagee-la en ZIP, uploade le ZIP
dans le HUB.

---

## What is this?

AI HUB Clayens is a centralized enterprise platform that surfaces AI agents,
apps, and prompts for ~5000 collaborators. **Tier 2 apps** are
non-conversational interactive web apps — calculators, dashboards,
simulators, generators — that run inside a sandboxed iframe mounted by the
HUB.

This template is the **starting point** every Tier 2 maker uses. It ships:

- A working Vite + TypeScript scaffold.
- A **synced copy** of the HUB's SDK (`window.aiHub`) — the official surface
  for HUB↔bundle communication, ADR-010.
- A `manifest.json` template with the V1 fields the HUB enforces.
- A packaging script that validates the manifest, walks `dist/`, and zips
  the build into a bundle the HUB will accept.
- A minimal example app that demonstrates every SDK method.

The example app is intentionally functional-bare — system fonts, no
framework, no design. Replace it with your own UI.

---

## Prerequisites

- **Node.js 20 or newer** (the scaffold tests on 22).
- **npm** (lockfile is `package-lock.json`).

---

## Quick start

```bash
# 1. Fork or clone this repo.
git clone https://github.com/ClayensAI/ai-hub-app-template.git my-app
cd my-app

# 2. Copy the env file and edit VITE_HUB_ORIGIN to match the HUB you
#    will embed against (see "Configuring VITE_HUB_ORIGIN" below).
cp .env.example .env.local
$EDITOR .env.local

# 3. Install dependencies.
npm install

# 4. Run the dev server. Vite picks an available port (usually 5173).
#    Note that opening the dev URL directly will fail SDK connection — the
#    SDK only works inside the HUB's iframe. The dev server is useful for
#    iterating on your UI; SDK testing happens through the HUB.
npm run dev

# 5. Edit `manifest.json` (name, description, appVersion, capabilities)
#    and `src/main.ts` (your app code).

# 6. Build + package. Produces ./bundle-<name>-<appVersion>.zip.
npm run package

# 7. Upload the ZIP through the HUB to publish your bundle.
```

---

## The SDK — what your app can do

The SDK at `src/ai-hub-sdk/ai-hub-sdk.ts` exposes a typed API once you
connect:

```ts
import { connectToHub } from './ai-hub-sdk/ai-hub-sdk'

const aiHub = await connectToHub({
  hubOrigin: import.meta.env.VITE_HUB_ORIGIN,
})
```

### Methods

| Method | Capability gate | Purpose |
|---|---|---|
| `ready()` | — | Announce the bundle is ready. Triggers the initial `theme` push if `theme` is declared. |
| `getContext()` | `context` | Resolve with `{ displayName, theme, locale }`. Strict-fields — NO `oid`, NO `email`, NO `roles`. Times out after 5 s if the cap was not declared. |
| `onThemeChange(cb)` | `theme` | Subscribe to HUB theme pushes. V1 sends one initial theme after `ready` if the cap is declared; further pushes will fire when the HUB theme switcher lands. Returns an unsubscribe function. |
| `resize(height)` | — | Ask the HUB to set the iframe's height (integer px, 1..10000). Out-of-range values are dropped by the HUB. |
| `notify(severity, message)` | `notify` | Send a transient notification. Plain text 1..200 chars, severity `'info'` or `'warn'`. The HUB audits severity + length only — the text never enters the audit string (log-injection guard). |
| `download({ name, bytes })` | `download` | Ask the HUB to save a file for the user (the sandbox blocks downloads from the iframe). Allowed: `.pdf`, `.docx`, `.xlsx`, `.pptx`, `.txt`, and `.zip` of those. The HUB checks type, signature and size (≤ 50 MB) and saves only when the user clicks in the HUB's confirmation. See [Downloading several files as one zip](#downloading-several-files-as-one-zip). |
| `callBackend({ backend, … })` | `backend` | Call a private service through the HUB relay — the HUB adds the service's keys server-side. See [Calling a private service](#calling-a-private-service). |

### Capability gates — declare what you call

Every method except `ready` and `resize` is **capability-gated**. The HUB
checks `manifest.capabilities` and silently drops any message whose
capability you did not declare.

| If you call… | …declare in `manifest.capabilities` |
|---|---|
| `getContext()` | `"context"` |
| `onThemeChange(...)` (to receive theme pushes) | `"theme"` |
| `notify(...)` | `"notify"` |
| `download(...)` | `"download"` |
| `callBackend(...)` | `"backend"` |
| `ready()` / `resize(...)` | (no declaration needed) |

If you call a method whose capability is not declared, the HUB drops the
message and logs `[tier2-bridge] reject: capability-not-declared` in its
DevTools console. Your call has no effect.

### Why a stolen / forwarded port is bounded by design

The HUB↔bundle channel is a `MessageChannel` with port transfer (ADR-010).
A captured port can carry only the surface above — none of its messages
carries a token or PII. `callBackend` can only reach backends an admin
declared for this app, as the signed-in user, rate-limited and audited;
the keys never cross the port.
The strict-fields `getContext` response is the load-bearing invariant
behind this safety: even a malicious/stolen port leaks at most a
display name, theme, and locale.

---

## Calling a private service

**Never put a key in your app** — not in the code, not in `.env`, not in a
URL (`?code=`, `sig=`, `api-key`…). Everything in the bundle is readable by
every user. `npm run package` refuses bundles that look like they contain
one.

Instead, the HUB calls the service for you and adds the keys on its side:

```
your app  ──callBackend('translator')──▶  HUB (SSO user checked, keys from Key Vault)  ──▶  your service
```

### Setup (once per app)

1. Add `"backend"` to `manifest.capabilities`.
2. Ask a **HUB admin** to declare the backend on your app's page
   (*My creations → your app → Backends & secrets*): a short name
   (`translator`) and the service URL. Only admins can set URLs. If the URL
   you have contains a key (`sig=`, `code=`…), paste it whole: the HUB
   splits the key off and stores it as a secret.
3. On the same page, **you** (the owner) add the secrets: a name, where
   it goes (a header, a query parameter, or `Authorization: Bearer`), and
   the value. Values are write-only — nobody can read them back, you
   replace them to rotate.

### Calling

```ts
// JSON in, JSON out
const res = await aiHub.callBackend({
  backend: 'translator',          // the NAME declared on the HUB, never a URL
  method: 'POST',                 // default POST
  path: 'jobs',                   // optional, appended to the service URL
  query: { lang: 'en' },          // optional
  json: { fileName, fileContent },
})
if (!res.ok) throw new Error(`service answered ${res.status}`)
const { jobId } = res.json<{ jobId: string }>()

// binary in / out
const pdf = await aiHub.callBackend({
  backend: 'translator',
  path: `jobs/${jobId}/result`,
  method: 'GET',
  accept: 'application/pdf',
})
await aiHub.download({ name: 'translated.pdf', bytes: pdf.arrayBuffer() })
```

- Resolves for the service's **2xx and 4xx** answers (`status`, `ok`,
  `contentType`, `arrayBuffer()`, `text()`, `json()`).
- Rejects with `BackendCallError` and a `reason`: `rate-limited`, `busy`,
  `timeout`, `too-large`, `not-available` (backend not declared, or no
  access), `bad-request`, `upstream-error` (service 5xx or redirect),
  `network`.
- Limits: request ≤ **80 MB**, response ≤ **72 MB** (a 50 MB file in base64 JSON), **180 s** per call,
  120 calls/min per user. The HUB runs 4 calls at a time per app window and
  queues the next 32.

### Downloading several files as one zip

Build the archive in the browser (for example with
[`fflate`](https://github.com/101arrowz/fflate)) and hand it to `download`:

```ts
import { zipSync } from 'fflate'

const archive = zipSync({
  'Contrat_EN.docx': new Uint8Array(docxBytes),
  'Budget_EN.xlsx': new Uint8Array(xlsxBytes),
})
const result = await aiHub.download({ name: 'traductions.zip', bytes: archive })
if (result.outcome === 'rejected') console.warn(result.reason)
```

The HUB reads the archive's table of contents before offering it, and refuses
it with `unsafe-archive` unless every file inside is a `.pdf`, `.docx`,
`.xlsx`, `.pptx` or `.txt` (folders are fine; no nested zip), names are plain
relative paths (no `..`, no `\`, no drive letter, no duplicates), nothing is
encrypted or a symbolic link, and the archive stays within 500 files and
200 MB once extracted. The zip itself must be ≤ 50 MB.

### Work longer than ~3 minutes: the job contract

One call cannot outlast the HUB's limit. For long work, make the service
asynchronous and poll — each step is an ordinary `callBackend`:

| Step | Request | Answer |
|---|---|---|
| start | `POST jobs` | `202 { jobId }` |
| status | `GET jobs/{jobId}` | `{ status: 'running' \| 'completed' \| 'failed' }` |
| result | `GET jobs/{jobId}/result` | the bytes |

Poll every 5–10 s, not faster.

### On the service side

- Require the key the HUB sends (Function key, flow `sig`, API key). With
  the key mandatory, only the HUB can call you.
- **No CORS** — the browser never calls you directly. Remove any
  `Access-Control-Allow-Origin: *`.
- The HUB adds `x-aihub-user-oid` (the signed-in user's Entra object id).
  You can rely on it only because the key keeps everyone but the HUB out.
- Never return a URL that contains a key (e.g. Durable Functions'
  `statusQueryGetUri`). The HUB drops `Location` and `Set-Cookie` anyway.
- Redirects are not followed: answer directly.

---

## The manifest

`manifest.json` at the repo root declares your app to the HUB.

| Field | Type / constraint | Required | Default in template |
|---|---|---|---|
| `manifestVersion` | literal `1` | yes | `1` |
| `name` | string 1..120 | yes | `"Example Tier 2 App"` |
| `description` | string 1..2000 | yes | (a one-line demo) |
| `appVersion` | semver `MAJOR.MINOR.PATCH[-prerelease]` | yes | `"1.0.0"` |
| `entry` | path-safe string, **`.html` or `.htm` only** | yes | `"index.html"` |
| `icon` | optional path-safe string | no | omitted |
| `capabilities` | array of `"notify" \| "theme" \| "context"` | no | `["notify","theme","context"]` |

The `entry` field is the iframe document root and must be HTML —
the HUB rejects `.json`, `.js`, `.map`, etc. there. Other assets your
bundle ships can use any allowed extension (see below).

`manifest.json` is validated locally by `scripts/package.mjs` against the
synced Zod schema **before** the ZIP is produced — you see a clear error
locally rather than at upload time.

### Common manifest errors

| Symptom (during `npm run package`) | Cause |
|---|---|
| `entry must be a safe relative path` | `entry` contains `..`, `/` prefix, `\`, `://`, or `\0`. |
| `entry "x.json" is not an HTML extension` (HUB-side at upload) | `entry` is not `.html` or `.htm`. |
| `appVersion must be MAJOR.MINOR.PATCH` | `appVersion` is not strict semver (e.g. `"1.0"` or `"v1.0.0"`). |
| `Invalid enum value … in capabilities` | A capability outside `notify` / `theme` / `context`. |

---

## Configuring `VITE_HUB_ORIGIN`

The SDK validates `event.origin === VITE_HUB_ORIGIN` **strict-equal** on
the init handshake (ADR-010, no regex, no `.endsWith()`). A mismatch
silently drops the handshake — `connectToHub()` rejects with a
**10-second timeout error** in DevTools.

`VITE_HUB_ORIGIN` must match the actual HUB origin including the port.
**Even one character off** (3000 vs 3001, http vs https, trailing
slash) breaks the handshake.

| Environment | Value |
|---|---|
| Local dev (HUB on Next default port, often `:3001` because `:3000` is busy) | `http://localhost:3001` |
| Local dev (HUB on `:3000`) | `http://localhost:3000` |
| Clayens staging | `# TODO: confirmer` — see `.env.example` |
| Clayens production | `# TODO: confirmer` — see `.env.example` |

### Symptom: 10-second SDK timeout

`HubInitTimeoutError: Timed out waiting for HUB init envelope` after 10 s
means the handshake never validated. Check, in order:

1. `VITE_HUB_ORIGIN` matches the HUB's actual origin (port included).
2. The HUB is actually running and serving the wrapper page that mounts your iframe.
3. The HUB log shows `[tier2-bridge] ready` for your bundle (= the handshake completed but your code never called `aiHub.ready()`).

---

## Why the build inlines all JS/CSS into a single HTML file

The HUB serves Tier 2 bundles inside an iframe with
`sandbox="allow-scripts"` (no `allow-same-origin`), which makes the
iframe's origin **opaque** (`origin === 'null'`). The HUB
**deliberately does not ship** `Access-Control-Allow-Origin` on the
byte route — security decision #24-bis: CORP-only override
(`Cross-Origin-Resource-Policy: cross-origin`), no CORS opened.

This means **any subresource fetch from inside the iframe fails**:

- `<script type="module" src="...">` is fetched in CORS mode **by the
  WHATWG HTML spec**, regardless of the `crossorigin` attribute. CORS
  requires `Access-Control-Allow-Origin` on the response. The HUB
  ships none → browser blocks → bundle never runs.
- `<link rel="stylesheet" href="...">` with Vite's default
  `crossorigin` attribute also enters CORS mode. Same outcome.

We close the whole class of cross-origin negotiation **structurally**:
the build inlines every JS and CSS asset directly into `index.html` as
the script's text content / a `<style>` tag. **There is no
subresource to fetch. CORS becomes irrelevant.**

This is done by the `viteSingleFile` plugin in `vite.config.ts`. The
output `index.html` contains the entire app (HTML + inline JS +
inline CSS). The ZIP that ships to the HUB has only **two entries**:
`manifest.json` and `index.html`.

The `ai-hub-strip-crossorigin` plugin and the post-build guard in
`scripts/package.mjs` are kept as **defense in depth**. With
`viteSingleFile` in front there is nothing for them to strip, but they
catch regressions:

- If a maker adds an external CDN asset (`<link href="https://cdn..."
  crossorigin>`), the strip cleans it up.
- If a future Vite/singlefile interaction emits `<script src=>` or
  `<link href="...assets/">` again, the post-build guard fails the
  build before any ZIP is shipped.

### Implications for makers

- **Bundle size matters for the HTML.** All your JS + CSS lives inside
  `index.html`. With Vite's tree-shaking and minification this is fine
  for any normal Tier 2 widget (calculators, dashboards, simulators),
  but if you find yourself building a 5 MB SPA with 30 dynamic chunks,
  the inlining model is no longer the right fit — talk to the platform
  team about dedicated-subdomain embedding before forking the config.

- **No code splitting.** Dynamic `import()` is inlined into the main
  chunk. Most Tier 2 apps don't need splitting; if yours does, see
  the note above.

- **Sourcemaps are disabled in production builds** (singlefile would
  either bloat the HTML with a 240 KB sourcemap or emit a separate
  `.map` the HUB has to serve anyway). Re-enable for local debugging
  with `vite build --sourcemap`.

**Do not remove `viteSingleFile` or the strip plugin** without
re-reading the HUB threat-model (chains #24 / #24-bis) and
re-architecting the HUB embedding model.

## Build and package

```bash
npm run package
```

…runs `vite build` then `scripts/package.mjs`, which:

1. Validates `manifest.json` via the local Zod schema (fail-fast).
2. Asserts `dist/<manifest.entry>` exists on disk.
3. Copies `manifest.json` into `dist/manifest.json` (root of the future ZIP).
4. Walks `dist/` recursively:
   - rejects symlinks,
   - rejects paths that fail the same path-safety check the HUB runs,
   - rejects extensions outside the allowed set,
   - enforces caps: ≤ 1000 entries, ≤ 200 MB uncompressed, per-entry ratio ≤ 100.
5. Zips with deflate (`archiver`).
6. Checks the final ZIP is ≤ 50 MB compressed.

Output: `./bundle-<name>-<appVersion>.zip`.

### Allowed file extensions

The HUB serves only these extensions; the packaging script rejects
anything else (a single foreign extension fails the whole build):

```
.html  .htm  .js  .mjs  .css  .json
.png  .jpg  .jpeg  .gif  .svg  .webp  .ico
.woff  .woff2  .ttf  .eot
.txt  .md  .map  .webmanifest
```

If your build pipeline produces something else (e.g. `.wasm`, `.avif`),
either eliminate it or open a request on the HUB side to add it to the
whitelist.

---

## What you cannot do (yet)

The Tier 2 sandbox is deliberately tight. V1 limitations:

- **No REST calls back to the HUB.** The SDK is a closed capability
  surface. There is no generic "run this" channel by design (`security.md`
  §14 r7). Private services go through `callBackend` (above), to backends
  an admin declared — never to an arbitrary URL.
- **No top-frame navigation.** The iframe is `sandbox="allow-scripts"`
  (no `allow-top-navigation`).
- **No `eval` / `new Function(string)` of network-fetched code.** The HUB
  enforces a strict CSP on the byte response.
- **No cookies, no `localStorage` shared with the HUB.** The iframe is
  opaque-origin (ADR-010); cookies are not yours.
- **No service worker.** Not supported in opaque-origin iframes by spec.
- **No third-party iframes.** Your bundle cannot mount nested iframes
  into other origins through the sandbox.

---

## Updating the SDK (mainteneur — advanced)

The four files under `src/ai-hub-sdk/` are **synced from the HUB**. To
pull a fresh copy:

```bash
AI_HUB_PLATFORM_DIR=/path/to/ai-hub-platform npm run sync:sdk
```

The script:

- Reads `protocol.ts`, `ai-hub-sdk.ts`, `manifest.ts`, `path-safety.ts` from the HUB.
- Strips `import 'server-only'` from the two Zod files (the only sanctioned modification).
- Prepends a `// GENERATED — DO NOT EDIT` header on each.
- Prints the HUB short SHA — use it as the commit message:

```bash
git commit -am "chore(sdk): sync from ai-hub-platform@<sha>"
```

**Direction is one-way: HUB → template.** Edits to `src/ai-hub-sdk/` files
are discarded on the next sync. If the protocol must change, the change
lands first in `ai-hub-platform`, then this template pulls it.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| SDK times out after 10 s | `VITE_HUB_ORIGIN` mismatch | Match the HUB's actual origin (port included) |
| `manifest.entry "X" is missing from dist/` | Vite did not produce `X` | Make sure `manifest.entry` matches what Vite outputs (default `index.html`) |
| `Extension not allowed for X (ext=".Y")` | Asset extension outside the whitelist | Either reconfigure your build to avoid it, or open a HUB-side request |
| `Symlink forbidden in dist/` | A `node_modules` link or workspace shortcut crept into `dist/` | Clean and rebuild |
| `Compression ratio … exceeds 100` | Highly redundant content (often very large empty JSON or padding) | Trim the offending file |
| `Uncompressed total exceeds … bytes` | Bundle too big | Trim or split |
| `Final ZIP is … bytes — exceeds 50 MB` | Bundle too big after compression | Trim assets |

---

## License / contact

Internal to Clayens. For questions, contact Batiste.
