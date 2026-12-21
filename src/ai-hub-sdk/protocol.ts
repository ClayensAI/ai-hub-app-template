// ─────────────────────────────────────────────────────────────────────────
// GENERATED — DO NOT EDIT IN THIS REPO.
// Source: ai-hub-platform → src/lib/tier2-sdk/protocol.ts
// Sync: `npm run sync:sdk` (requires AI_HUB_PLATFORM_DIR env var pointing
//       to a local checkout of ai-hub-platform).
// Direction is one-way: HUB → template. NEVER edit here — edit at source.
// ─────────────────────────────────────────────────────────────────────────
import { z } from 'zod'

/**
 * Tier 2 SDK protocol — V1 wire format for HUB↔bundle communication.
 *
 * Shared between the HUB-side bridge (`IframeBridge.tsx` + `bridge-core.ts`)
 * AND the bundle-side SDK (`ai-hub-sdk.ts`). NO `'server-only'` import — this
 * module is consumed in the browser by both versants. The HUB is the source
 * of truth; `ai-hub-app-template` syncs this file in a separate PR.
 *
 * ADR-010 anchors the design:
 *   - The iframe runs `sandbox="allow-scripts"` (no `allow-same-origin`) →
 *     opaque origin → NO `window.addEventListener('message', …)` is installed
 *     on the HUB side. Possession of the transferred port is the
 *     authentication primitive (capability messaging).
 *   - The init handshake is the ONLY `targetOrigin: '*'` in the codebase
 *     (transferList confines delivery to the just-mounted iframe). The
 *     `nonce` it carries is a mount-correlation identifier, NOT an
 *     authentication secret.
 *
 * V1 surface — conservative-by-design — is exactly nine message types:
 *
 *   Bundle → HUB (port2 → port1):
 *     - `ready`        : protocol-essential; no payload
 *     - `getContext`   : capability `context`; carries `id` for correlation
 *     - `resize`       : protocol-essential; carries `height`
 *     - `notify`       : capability `notify`; plain-text only, 1..200 chars
 *     - `download`     : capability `download` (ADR-029); carries `id`, a
 *                        file `name` and the file `bytes` (ArrayBuffer,
 *                        transferred). The HUB validates type + signature,
 *                        then asks the USER to confirm in HUB chrome; the
 *                        download itself starts from the HUB page, never
 *                        from the sandboxed iframe.
 *     - `backendRequest`: capability `backend` (ADR-030); carries `id`, a
 *                        backend NAME (never a URL), method, path, query and
 *                        an optional body (ArrayBuffer, transferred). The HUB
 *                        page forwards it to its server-side relay, which
 *                        adds the app's secrets from Key Vault. No secret and
 *                        no token ever crosses the port.
 *
 *   HUB → bundle (port1 → port2):
 *     - `context`      : response to `getContext`, matches `id`; carries
 *                        ONLY `displayName`, `theme`, `locale`. NO `oid`,
 *                        NO `email`, NO `roles`, NO `tenant`.
 *     - `theme`        : capability `theme` push; carries new `theme`
 *     - `downloadResult`: response to an accepted-for-processing `download`,
 *                        matches `id`; `saved` | `dismissed` | `rejected`.
 *     - `backendResponse`: answer to a `backendRequest`, matches `id`;
 *                        backend status + content type + body, or a reason.
 *
 * Capability gating happens on the HUB side (`bridge-core.ts`): a bundle
 * that did not declare a capability in its manifest cannot invoke the
 * capability's message types, even if it sends a perfectly-formed payload.
 * The HUB is the trust boundary; the SDK on the bundle side may also
 * defensively skip non-declared caps for UX, but the HUB does not trust it.
 *
 * All inbound port payloads are `Zod.parse()`d. Invalid payloads → silent
 * drop + audit `postMessageRejected` (audit callback injected; V1 sink is
 * the browser console, follow-up PR will wire browser-side App Insights).
 */

/** Init handshake envelope. The HUB posts this to `iframe.contentWindow`
 *  with `targetOrigin: '*'` and `transfer: [port2]`. The bundle's SDK
 *  installs a one-shot `window` message listener for this envelope only,
 *  validates `event.origin === <expected HUB origin>` (the HUB parent is
 *  NOT opaque — its origin is real and verifiable), captures `event.ports[0]`,
 *  and removes the listener. */
export const InitEnvelopeSchema = z.object({
  type: z.literal('aihub:init'),
  /** Mount-correlation identifier. NOT a secret, NOT an authenticator.
   *  Possession of the transferred port is the authorisation primitive
   *  (ADR-010). The nonce is a log/correlation handle so audit consumers
   *  can tie events to a specific iframe mount. */
  nonce: z.string().min(1).max(128),
})
export type InitEnvelope = z.infer<typeof InitEnvelopeSchema>

/* ─────────────── Bundle → HUB (FromBundle) ─────────────── */

export const ReadySchema = z.object({
  type: z.literal('ready'),
})
export type ReadyMessage = z.infer<typeof ReadySchema>

export const GetContextSchema = z.object({
  type: z.literal('getContext'),
  /** Correlation id; the HUB echoes it back on the matching `context`
   *  response. Bounded to keep the discriminated union tight; uuid v4
   *  fits comfortably. */
  id: z.string().min(1).max(64),
})
export type GetContextMessage = z.infer<typeof GetContextSchema>

export const ResizeSchema = z.object({
  type: z.literal('resize'),
  /** Pixel height. Clamped server-side regardless; this is a sanity
   *  cap so a bundle cannot push absurd values that defeat the clamp. */
  height: z.number().int().min(1).max(10000),
})
export type ResizeMessage = z.infer<typeof ResizeSchema>

export const NotifySchema = z.object({
  type: z.literal('notify'),
  severity: z.enum(['info', 'warn']),
  /** Plain text, bundle-controlled. The HUB MUST NOT render this in
   *  the DOM (never `innerHTML`). V1 logs it via the audit callback
   *  as a separate value (never concatenated into the log string —
   *  guards against log-injection via newlines / forged event lines).
   *  Future toast UX will use `textContent`. */
  message: z.string().min(1).max(200),
})
export type NotifyMessage = z.infer<typeof NotifySchema>

/** Hard cap on a downloadable file (ADR-029; 50 MB since the 2026-12-22
 *  amendment, so a zip of several documents fits). Shared with the
 *  bundle-side SDK so it can refuse early; the HUB re-checks regardless. */
export const DOWNLOAD_MAX_BYTES = 50 * 1024 * 1024

/** Realm-safe ArrayBuffer check: `instanceof` fails across realms (iframe,
 *  structured clone in some test environments), the brand check does not. */
const isArrayBuffer = (v: unknown): v is ArrayBuffer =>
  Object.prototype.toString.call(v) === '[object ArrayBuffer]'

export const DownloadRequestSchema = z.object({
  type: z.literal('download'),
  /** Correlation id, echoed on the matching `downloadResult`. */
  id: z.string().min(1).max(64),
  /** Bundle-proposed file name. Untrusted: the HUB sanitises it
   *  (`download-policy.ts`) and never uses it to build a path. */
  name: z.string().min(1).max(255),
  /** File content. Size is NOT capped here so an oversized file gets an
   *  explicit `too-large` result instead of a silent drop. */
  bytes: z.custom<ArrayBuffer>(isArrayBuffer, 'bytes must be an ArrayBuffer'),
})
export type DownloadRequestMessage = z.infer<typeof DownloadRequestSchema>

/** Relay caps (ADR-030), shared with the bundle-side SDK so it can refuse
 *  early; the HUB page and the relay route re-check regardless. Both cover
 *  a 50 MB document carried as base64 in JSON (~67 MB): 80 MB in leaves room
 *  for a glossary, 72 MB out for the JSON around a 50 MB result — the
 *  largest file `download` accepts (ADR-029). */
export const BACKEND_MAX_REQUEST_BYTES = 80 * 1024 * 1024
export const BACKEND_MAX_RESPONSE_BYTES = 72 * 1024 * 1024

export const BACKEND_NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/

export const BackendRequestSchema = z.object({
  type: z.literal('backendRequest'),
  /** Correlation id, echoed on the matching `backendResponse`. */
  id: z.string().min(1).max(64),
  /** Name of a backend an ADMIN declared for this app. The app never
   *  supplies a URL: it can only reach what the HUB was told to reach. */
  backend: z.string().regex(BACKEND_NAME_PATTERN),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  /** Path under the backend's base URL, `/`-separated (e.g. `jobs/123`).
   *  Empty = the base URL itself. `.`/`..` segments are refused. */
  path: z.string().max(512),
  query: z
    .record(z.string().min(1).max(64), z.string().max(2048))
    .refine((q) => Object.keys(q).length <= 50, 'too many query parameters')
    .optional(),
  contentType: z.string().min(1).max(200).optional(),
  accept: z.string().min(1).max(200).optional(),
  /** Request body. Size is checked by the handler (explicit `too-large`). */
  body: z.custom<ArrayBuffer>(isArrayBuffer, 'body must be an ArrayBuffer').optional(),
})
export type BackendRequestMessage = z.infer<typeof BackendRequestSchema>

export const FromBundleSchema = z.discriminatedUnion('type', [
  ReadySchema,
  GetContextSchema,
  ResizeSchema,
  NotifySchema,
  DownloadRequestSchema,
  BackendRequestSchema,
])
export type FromBundleMessage = z.infer<typeof FromBundleSchema>

/* ─────────────── HUB → bundle (FromHub) ─────────────── */

export const ContextResponseSchema = z.object({
  type: z.literal('context'),
  /** Matches the `id` from the originating `getContext` request. */
  id: z.string().min(1).max(64),
  /** Strict-fields-only: `displayName`, `theme`, `locale`.
   *  NO `oid`, NO `email`, NO `roles`, NO `tenant`. The strict shape
   *  is the load-bearing constraint that makes the "untrusted recipient"
   *  invariant (ADR-010 design principle) safe — a stolen port leaks at
   *  worst a low-sensitivity user context.
   *
   *  Tested negatively in `bridge-core.test.ts` (assertions exclude
   *  every forbidden field). */
  displayName: z.string().min(1).max(120),
  theme: z.enum(['light', 'dark']),
  locale: z.enum(['fr-FR', 'en-US']),
})
export type ContextResponseMessage = z.infer<typeof ContextResponseSchema>

export const ThemePushSchema = z.object({
  type: z.literal('theme'),
  theme: z.enum(['light', 'dark']),
})
export type ThemePushMessage = z.infer<typeof ThemePushSchema>

export const DownloadRejectReasonSchema = z.enum([
  'busy',
  'empty',
  'too-large',
  'unsupported-type',
  'type-mismatch',
  /** A `.zip` whose contents the HUB refuses (inner type, unsafe name,
   *  encryption, symlink, bomb-like ratio, malformed structure). */
  'unsafe-archive',
])
export type DownloadRejectReason = z.infer<typeof DownloadRejectReasonSchema>

export const DownloadResultSchema = z.object({
  type: z.literal('downloadResult'),
  id: z.string().min(1).max(64),
  /** `saved`: the user clicked Download in HUB chrome. `dismissed`: the user
   *  declined. `rejected`: the HUB refused (see `reason`). */
  outcome: z.enum(['saved', 'dismissed', 'rejected']),
  reason: DownloadRejectReasonSchema.optional(),
})
export type DownloadResultMessage = z.infer<typeof DownloadResultSchema>

export const BackendErrorReasonSchema = z.enum([
  /** Too many calls of this app are already open on this page. */
  'busy',
  /** No answer within the time budget (~3 min). Use the job pattern. */
  'timeout',
  /** Request or response over the relay caps. */
  'too-large',
  /** Too many calls per minute. Retry later. */
  'rate-limited',
  /** Unknown backend, capability not declared, or no access. */
  'not-available',
  /** Path, query or content type refused by the relay. */
  'bad-request',
  /** The backend answered 5xx (or a redirect, which is never followed). */
  'upstream-error',
  /** The backend could not be reached, or the connection broke. */
  'network',
])
export type BackendErrorReason = z.infer<typeof BackendErrorReasonSchema>

export const BackendResponseSchema = z.object({
  type: z.literal('backendResponse'),
  id: z.string().min(1).max(64),
  outcome: z.enum(['ok', 'error']),
  /** Backend HTTP status (2xx or 4xx) when `outcome === 'ok'`. */
  status: z.number().int().min(200).max(499).optional(),
  contentType: z.string().max(200).optional(),
  body: z.custom<ArrayBuffer>(isArrayBuffer, 'body must be an ArrayBuffer').optional(),
  reason: BackendErrorReasonSchema.optional(),
})
export type BackendResponseMessage = z.infer<typeof BackendResponseSchema>

export const FromHubSchema = z.discriminatedUnion('type', [
  ContextResponseSchema,
  ThemePushSchema,
  DownloadResultSchema,
  BackendResponseSchema,
])
export type FromHubMessage = z.infer<typeof FromHubSchema>

/* ─────────────── Capability mapping ─────────────── */

/** Manifest capability enum — kept in sync with `src/lib/zod/manifest.ts`. */
export type Capability = 'notify' | 'theme' | 'context' | 'download' | 'backend'

/** Which capability gates each from-bundle message type. Types absent
 *  from this map are protocol-essential and NEVER capability-gated
 *  (`ready`, `resize`). */
export const CAPABILITY_FOR_FROM_BUNDLE: Record<string, Capability | undefined> = {
  ready: undefined,
  getContext: 'context',
  resize: undefined,
  notify: 'notify',
  download: 'download',
  backendRequest: 'backend',
}

/** Which capability gates each HUB-initiated push. The HUB MUST NOT
 *  send a `theme` push to a bundle whose manifest did not declare the
 *  `theme` capability. */
export const CAPABILITY_FOR_HUB_PUSH: Record<string, Capability | undefined> = {
  context: 'context',
  theme: 'theme',
  downloadResult: 'download',
  backendResponse: 'backend',
}
