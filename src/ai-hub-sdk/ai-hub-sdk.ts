// ─────────────────────────────────────────────────────────────────────────
// GENERATED — DO NOT EDIT IN THIS REPO.
// Source: ai-hub-platform → src/lib/tier2-sdk/ai-hub-sdk.ts
// Sync: `npm run sync:sdk` (requires AI_HUB_PLATFORM_DIR env var pointing
//       to a local checkout of ai-hub-platform).
// Direction is one-way: HUB → template. NEVER edit here — edit at source.
// ─────────────────────────────────────────────────────────────────────────
/**
 * window.aiHub SDK — bundle-side (Tier 2).
 *
 * SOURCE OF TRUTH = HUB. Sync to `ai-hub-app-template` is a SEPARATE PR.
 * The maker imports this file at build-time via Vite, bundles it into
 * their ZIP, and calls `connectToHub({ hubOrigin })` from their entry HTML.
 *
 * ADR-010 + security.md §14 carve-out anchor the protocol:
 *   - The bundle iframe is sandbox-opaque (origin === 'null'). The HUB
 *     posts the init handshake to `iframe.contentWindow` with
 *     `targetOrigin: '*'` and `transfer: [port2]`. This SDK installs a
 *     ONE-SHOT `window.addEventListener('message', …)` to capture that
 *     port, then removes itself.
 *   - The listener validates `event.origin === <expected HUB origin>`.
 *     The HUB parent is NOT opaque — its origin is real and verifiable —
 *     so this check is mandatory and load-bearing. It is the ONE
 *     window-listener origin-check the SDK installs; all subsequent
 *     traffic flows over the captured port (no origin to check on
 *     MessagePort messages by spec — possession of the port IS the
 *     authentication primitive).
 *
 * NO `'server-only'` import — this module ships to the browser and
 * runs inside the bundle's iframe context.
 */

import {
  BACKEND_MAX_REQUEST_BYTES,
  type BackendErrorReason,
  type BackendRequestMessage,
  type Capability,
  type ContextResponseMessage,
  DOWNLOAD_MAX_BYTES,
  type DownloadRejectReason,
  type DownloadRequestMessage,
  FromHubSchema,
  InitEnvelopeSchema,
  type NotifyMessage,
  type ResizeMessage,
  type ThemePushMessage,
} from './protocol'

export type ConnectToHubOptions = {
  /** The expected HUB parent origin (e.g. `'https://hub.aihub.clayens.fr'`
   *  or `'http://localhost:3000'`). Set at build time via your Vite env
   *  (`import.meta.env.VITE_HUB_ORIGIN`). The SDK refuses any init
   *  envelope whose `event.origin` does not strict-equal this value.
   *  No regex, no `.endsWith()` — exact match only. */
  hubOrigin: string
  /** Window-like override for tests. Defaults to `globalThis.window`.
   *  Production callers should NOT pass this. */
  win?: WindowLikeForSdk
  /** Maximum wait for the HUB's init envelope before rejecting.
   *  Default: 10 seconds. */
  initTimeoutMs?: number
}

/** Minimal `window`-shaped surface the SDK depends on. Lets the test
 *  suite stub the shape with a plain `EventTarget` + spies, no jsdom. */
export type WindowLikeForSdk = {
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void
}

export type AiHubApi = {
  /** Announces to the HUB that the bundle is ready. Triggers the
   *  initial `theme` push if the bundle declared the `theme` capability
   *  in its manifest. Idempotent — extra calls are no-ops. */
  ready(): void
  /** Requests the strict-fields user context. Resolves with
   *  `{ displayName, theme, locale }`. Times out after 5 s (the HUB
   *  may not respond if the bundle did not declare `context`). */
  getContext(): Promise<{
    displayName: string
    theme: 'light' | 'dark'
    locale: 'fr-FR' | 'en-US'
  }>
  /** Subscribes to HUB-side theme changes. Returns an unsubscribe fn.
   *  The HUB pushes a single initial theme right after `ready()` if the
   *  `theme` capability was declared; further pushes fire only if the
   *  HUB theme switcher is wired (V1: not wired — promised-API surface). */
  onThemeChange(cb: (theme: 'light' | 'dark') => void): () => void
  /** Asks the HUB to resize the iframe's height. Bundle MUST send a
   *  positive integer ≤ 10000. Out-of-range values are dropped by the
   *  HUB without notice. */
  resize(height: number): void
  /** Emits a transient notification to the HUB. The HUB validates the
   *  payload, audits the event (severity + length only — NEVER the
   *  message text), and renders the text via `textContent` (NEVER
   *  `innerHTML`) when a toast UX lands. V1: HUB logs via console only. */
  notify(severity: 'info' | 'warn', message: string): void
  /** Asks the HUB to let the user save a file (capability `download`,
   *  ADR-029). The sandboxed iframe cannot download by itself; the HUB
   *  checks the type (pdf, docx, xlsx, pptx, txt — signature included) and
   *  size (≤ 50 MB), shows a confirmation bar, and saves the file only when
   *  the USER clicks Download. Resolves once the user decided or the HUB
   *  refused. `bytes` is copied, your buffer stays usable. */
  download(file: { name: string; bytes: ArrayBuffer | Uint8Array }): Promise<DownloadOutcome>
  /** Calls a private service through the HUB relay (capability `backend`,
   *  ADR-030). `backend` is the NAME an admin declared for this app on the
   *  HUB — never a URL. The HUB adds the service's secrets server-side (your
   *  bundle never holds a key) and forwards the request. Resolves with the
   *  service's answer for 2xx and 4xx; rejects with `BackendCallError`
   *  otherwise. Budget ~3 min per call: for longer work, start a job and
   *  poll it (see the template README). */
  callBackend(request: BackendCallRequest): Promise<BackendCallResponse>
}

export type BackendCallRequest = {
  backend: string
  /** Default `POST`. */
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** Path under the service's address, e.g. `jobs/123`. Default: none. */
  path?: string
  query?: Record<string, string>
  /** Sent as `application/json`. Use either `json` or `body`. */
  json?: unknown
  /** Raw body (binary or text). Set `contentType` with it. */
  body?: ArrayBuffer | Uint8Array | string
  contentType?: string
  accept?: string
  /** Default 210 s (just above the HUB's own budget). */
  timeoutMs?: number
}

export type BackendCallResponse = {
  /** HTTP status returned by the service (2xx or 4xx). */
  status: number
  ok: boolean
  contentType: string | null
  arrayBuffer(): ArrayBuffer
  text(): string
  json<T = unknown>(): T
}

export class BackendCallError extends Error {
  readonly reason: BackendErrorReason | 'timeout'
  constructor(reason: BackendErrorReason | 'timeout') {
    super(`Backend call failed: ${reason}`)
    this.name = 'BackendCallError'
    this.reason = reason
  }
}

export type DownloadOutcome =
  | { outcome: 'saved' | 'dismissed' }
  | { outcome: 'rejected'; reason: DownloadRejectReason | 'timeout' }

export class HubInitTimeoutError extends Error {
  constructor() {
    super('Timed out waiting for HUB init envelope')
    this.name = 'HubInitTimeoutError'
  }
}

const DEFAULT_INIT_TIMEOUT_MS = 10_000
const GET_CONTEXT_TIMEOUT_MS = 5_000
/** The user may take a while to click — generous, but bounded so a HUB that
 *  never answers (capability not declared) does not leak the promise. */
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000
const BACKEND_TIMEOUT_MS = 210_000

/** Copies the caller's data into a fresh, transferable ArrayBuffer. */
function toTransferableBody(request: BackendCallRequest): {
  body?: ArrayBuffer
  contentType?: string
} {
  if (request.json !== undefined) {
    return {
      body: new TextEncoder().encode(JSON.stringify(request.json)).buffer as ArrayBuffer,
      contentType: request.contentType ?? 'application/json',
    }
  }
  if (request.body === undefined) return { contentType: request.contentType }
  if (typeof request.body === 'string') {
    return {
      body: new TextEncoder().encode(request.body).buffer as ArrayBuffer,
      contentType: request.contentType ?? 'text/plain;charset=utf-8',
    }
  }
  const body =
    request.body instanceof Uint8Array
      ? (request.body.slice().buffer as ArrayBuffer)
      : request.body.slice(0)
  return { body, contentType: request.contentType ?? 'application/octet-stream' }
}

function buildBackendResponse(
  status: number,
  contentType: string | null,
  buffer: ArrayBuffer,
): BackendCallResponse {
  return {
    status,
    ok: status >= 200 && status < 300,
    contentType,
    arrayBuffer: () => buffer,
    text: () => new TextDecoder().decode(buffer),
    json: <T>() => JSON.parse(new TextDecoder().decode(buffer)) as T,
  }
}

/**
 * Connect the bundle to the HUB. Returns a Promise that resolves to
 * the typed `AiHubApi` once the HUB has transferred the port.
 *
 * The function:
 *   1. Installs a one-shot `window.addEventListener('message', …)`.
 *   2. Validates the inbound envelope strict-equals `hubOrigin` (origin)
 *      AND matches the `InitEnvelopeSchema` (Zod) AND carries a port.
 *   3. Removes the listener as soon as a valid envelope arrives.
 *   4. Builds the typed API around the captured port.
 *
 * Any inbound message that fails any of (origin, schema, port-present)
 * is silently ignored — the listener does NOT remove itself on a
 * malformed message. This prevents a spoofer from racing the HUB and
 * starving the legitimate handshake (the spoofer's bad envelope is
 * ignored; the real HUB envelope still has a path through).
 */
export function connectToHub(options: ConnectToHubOptions): Promise<AiHubApi> {
  const win: WindowLikeForSdk = options.win ?? (globalThis as { window: WindowLikeForSdk }).window
  const initTimeoutMs = options.initTimeoutMs ?? DEFAULT_INIT_TIMEOUT_MS

  return new Promise<AiHubApi>((resolve, reject) => {
    let settled = false
    const onInit = (event: MessageEvent): void => {
      if (settled) return
      // (1) Origin check — exact match against the configured HUB origin.
      //     The HUB parent is NOT opaque; this check is meaningful and
      //     load-bearing. Reject (silently drop) on mismatch — do NOT
      //     remove the listener, the real HUB may still post.
      if (event.origin !== options.hubOrigin) return
      // (2) Schema check.
      const parsed = InitEnvelopeSchema.safeParse(event.data)
      if (!parsed.success) return
      // (3) Port presence.
      const port = event.ports?.[0]
      if (!port) return
      // Valid handshake — capture and tear down the listener.
      settled = true
      clearTimeout(timeoutHandle)
      win.removeEventListener('message', onInit)
      resolve(buildAiHubApi(port))
    }

    win.addEventListener('message', onInit)

    const timeoutHandle = setTimeout(() => {
      if (settled) return
      settled = true
      win.removeEventListener('message', onInit)
      reject(new HubInitTimeoutError())
    }, initTimeoutMs)
  })
}

/** Build the API surface around a captured port. Internal — exported
 *  for testability. */
export function buildAiHubApi(port: MessagePort): AiHubApi {
  /** Pending getContext requests keyed by their correlation id. */
  const pendingContext = new Map<
    string,
    {
      resolve: (ctx: {
        displayName: string
        theme: 'light' | 'dark'
        locale: 'fr-FR' | 'en-US'
      }) => void
      reject: (err: Error) => void
      timer: ReturnType<typeof setTimeout>
    }
  >()
  const themeSubscribers = new Set<(theme: 'light' | 'dark') => void>()
  const pendingDownloads = new Map<
    string,
    { resolve: (o: DownloadOutcome) => void; timer: ReturnType<typeof setTimeout> }
  >()
  const pendingBackend = new Map<
    string,
    {
      resolve: (r: BackendCallResponse) => void
      reject: (e: BackendCallError) => void
      timer: ReturnType<typeof setTimeout>
    }
  >()

  port.onmessage = (event: MessageEvent): void => {
    // Defensive: validate every HUB-outbound message against FromHubSchema.
    // The HUB IS the trust boundary in this protocol; the bundle does not
    // structurally depend on this validation for security, but doing so
    // gives the bundle resilience against a future HUB regression that
    // would send malformed payloads.
    const parsed = FromHubSchema.safeParse(event.data)
    if (!parsed.success) return

    if (parsed.data.type === 'context') {
      const pending = pendingContext.get(parsed.data.id)
      if (!pending) return // stale or unknown id — drop
      clearTimeout(pending.timer)
      pendingContext.delete(parsed.data.id)
      pending.resolve({
        displayName: parsed.data.displayName,
        theme: parsed.data.theme,
        locale: parsed.data.locale,
      })
      return
    }
    if (parsed.data.type === 'theme') {
      for (const cb of themeSubscribers) {
        try {
          cb(parsed.data.theme)
        } catch {
          // Subscriber threw — swallow, do not let one bad callback
          // break the others.
        }
      }
      return
    }
    if (parsed.data.type === 'downloadResult') {
      const pending = pendingDownloads.get(parsed.data.id)
      if (!pending) return
      clearTimeout(pending.timer)
      pendingDownloads.delete(parsed.data.id)
      pending.resolve(
        parsed.data.outcome === 'rejected'
          ? { outcome: 'rejected', reason: parsed.data.reason ?? 'unsupported-type' }
          : { outcome: parsed.data.outcome },
      )
      return
    }
    if (parsed.data.type === 'backendResponse') {
      const pending = pendingBackend.get(parsed.data.id)
      if (!pending) return
      clearTimeout(pending.timer)
      pendingBackend.delete(parsed.data.id)
      if (parsed.data.outcome === 'ok' && parsed.data.status !== undefined) {
        pending.resolve(
          buildBackendResponse(
            parsed.data.status,
            parsed.data.contentType ?? null,
            parsed.data.body ?? new ArrayBuffer(0),
          ),
        )
      } else {
        pending.reject(new BackendCallError(parsed.data.reason ?? 'upstream-error'))
      }
      return
    }
  }
  port.start()

  return {
    ready(): void {
      port.postMessage({ type: 'ready' })
    },
    getContext(): Promise<{
      displayName: string
      theme: 'light' | 'dark'
      locale: 'fr-FR' | 'en-US'
    }> {
      const id = generateId()
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingContext.delete(id)
          reject(new Error('getContext timed out'))
        }, GET_CONTEXT_TIMEOUT_MS)
        pendingContext.set(id, { resolve, reject, timer })
        port.postMessage({ type: 'getContext', id })
      })
    },
    onThemeChange(cb: (theme: 'light' | 'dark') => void): () => void {
      themeSubscribers.add(cb)
      return () => {
        themeSubscribers.delete(cb)
      }
    },
    resize(height: number): void {
      const payload: ResizeMessage = { type: 'resize', height: Math.floor(height) }
      port.postMessage(payload)
    },
    notify(severity: 'info' | 'warn', message: string): void {
      const payload: NotifyMessage = { type: 'notify', severity, message }
      port.postMessage(payload)
    },
    download(file: { name: string; bytes: ArrayBuffer | Uint8Array }): Promise<DownloadOutcome> {
      // Copy, then transfer the copy: zero-copy to the HUB without detaching
      // the caller's buffer (the app typically keeps displaying the file).
      const copy =
        file.bytes instanceof Uint8Array ? file.bytes.slice().buffer : file.bytes.slice(0)
      if (copy.byteLength > DOWNLOAD_MAX_BYTES) {
        return Promise.resolve({ outcome: 'rejected', reason: 'too-large' })
      }
      const id = generateId()
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          pendingDownloads.delete(id)
          resolve({ outcome: 'rejected', reason: 'timeout' })
        }, DOWNLOAD_TIMEOUT_MS)
        pendingDownloads.set(id, { resolve, timer })
        const payload: DownloadRequestMessage = {
          type: 'download',
          id,
          name: file.name,
          bytes: copy,
        }
        port.postMessage(payload, [copy])
      })
    },
    callBackend(request: BackendCallRequest): Promise<BackendCallResponse> {
      const { body, contentType } = toTransferableBody(request)
      if (body && body.byteLength > BACKEND_MAX_REQUEST_BYTES) {
        return Promise.reject(new BackendCallError('too-large'))
      }
      const id = generateId()
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingBackend.delete(id)
          reject(new BackendCallError('timeout'))
        }, request.timeoutMs ?? BACKEND_TIMEOUT_MS)
        pendingBackend.set(id, { resolve, reject, timer })
        const payload: BackendRequestMessage = {
          type: 'backendRequest',
          id,
          backend: request.backend,
          method: request.method ?? 'POST',
          path: (request.path ?? '').replace(/^\/+|\/+$/g, ''),
          ...(request.query ? { query: request.query } : {}),
          ...(contentType ? { contentType } : {}),
          ...(request.accept ? { accept: request.accept } : {}),
          ...(body ? { body } : {}),
        }
        port.postMessage(payload, body ? [body] : [])
      })
    },
  }
}

/** Generate a correlation id. Prefer `crypto.randomUUID()` when
 *  available (modern browsers + Node 19+); fall back to a Math.random
 *  string for ancient environments. Length-bounded to fit the Zod
 *  schema's `id: max(64)` cap. */
function generateId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (c?.randomUUID) return c.randomUUID()
  return `id-${Math.random().toString(36).slice(2)}-${Date.now()}`
}

/** Re-exports for the template-side consumer who wants to inspect the
 *  declared capabilities at build time (rare; included for completeness). */
export type { Capability, ContextResponseMessage, ThemePushMessage }
