import { connectToHub, type AiHubApi } from './ai-hub-sdk/ai-hub-sdk'

/**
 * Example Tier 2 app — demonstrates every method of the window.aiHub SDK.
 *
 * Flow:
 *   1. `connectToHub({ hubOrigin })` waits for the HUB's init handshake
 *      (`{type:'aihub:init', nonce}` posted on `iframe.contentWindow` with
 *      `targetOrigin: '*'` + `transferList: [port2]`). The SDK validates
 *      `event.origin === hubOrigin` strict-equal (set via VITE_HUB_ORIGIN).
 *      A mismatch silently drops the handshake — you will see a 10-second
 *      timeout error. Check VITE_HUB_ORIGIN against the actual HUB origin
 *      including port.
 *   2. `ready()` announces the bundle. If the manifest declared the `theme`
 *      capability, the HUB pushes the current theme immediately after.
 *   3. `onThemeChange(cb)` subscribes to theme pushes.
 *   4. `ResizeObserver` → `resize(h)` auto-resizes the iframe.
 *   5. Buttons call `getContext()` and `notify()`.
 *
 * Audit visibility: every action you take here surfaces in the HUB's
 * DevTools console as `[tier2-bridge]` structured events (capabilities,
 * rate-limit drops, notify severity+length — message text NEVER appears
 * in the audit string, log-injection guard).
 */

const HUB_ORIGIN = import.meta.env.VITE_HUB_ORIGIN
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`#${id} missing in index.html`)
  return el as T
}

async function main(): Promise<void> {
  if (!HUB_ORIGIN) {
    $('bridge-status').textContent =
      'VITE_HUB_ORIGIN is not set — copy .env.example to .env.local and edit it'
    return
  }

  let aiHub: AiHubApi
  try {
    aiHub = await connectToHub({ hubOrigin: HUB_ORIGIN })
  } catch (err) {
    // Most common cause: HUB_ORIGIN does not match the actual parent origin.
    // The SDK rejects after 10s with a HubInitTimeoutError.
    $('bridge-status').textContent = `connection failed: ${(err as Error).message}`
    return
  }

  $('bridge-status').textContent = `connected (hubOrigin=${HUB_ORIGIN})`

  // Announce ready. If `theme` is in manifest.capabilities, the HUB pushes
  // the initial theme right after.
  aiHub.ready()

  // Subscribe to theme pushes. The HUB sends one initial push after `ready`
  // (if cap is declared) and stays silent in V1 (no theme switcher yet).
  aiHub.onThemeChange((theme) => {
    document.body.setAttribute('data-theme', theme)
    $('theme-display').textContent = theme
  })

  // Auto-resize: send the body's scrollHeight to the HUB whenever it changes.
  // `resize` is NEVER capability-gated — works regardless of manifest caps.
  const ro = new ResizeObserver(() => {
    aiHub.resize(document.body.scrollHeight)
  })
  ro.observe(document.body)

  // Get-context — capability-gated by `context`. Strict-fields response:
  // {displayName, theme, locale}. No oid, no email, no roles.
  $('btn-get-context').addEventListener('click', async () => {
    $('context-display').textContent = '(fetching…)'
    try {
      const ctx = await aiHub.getContext()
      $('context-display').textContent = JSON.stringify(ctx, null, 2)
    } catch (err) {
      $('context-display').textContent = `error: ${(err as Error).message}`
    }
  })

  // Notify — capability-gated by `notify`. Plain text 1..200 chars. The HUB
  // audits severity + message length only; the text never enters the audit
  // string (log-injection guard).
  $('btn-notify-info').addEventListener('click', () => {
    aiHub.notify('info', 'Hello from the example app (info)')
  })
  $('btn-notify-warn').addEventListener('click', () => {
    aiHub.notify('warn', 'Warning from the example app (warn)')
  })

  // Grow the page to trigger a resize event.
  const filler = $('filler')
  let growth = 0
  $('btn-grow').addEventListener('click', () => {
    growth += 100
    filler.style.height = `${growth}px`
  })
}

main().catch((err) => {
  // Reaching here means main() itself threw synchronously before the catch
  // inside it could fire — unexpected. Show the error for visibility.
  // eslint-disable-next-line no-console
  console.error('[example app] fatal:', err)
  document.body.textContent = `Fatal: ${err instanceof Error ? err.message : String(err)}`
})
