/* detect whether the app has a relay backend available.
   Two sources:
     1. same-origin: the app is served by server.js itself (local relay)
     2. remote base: a separately deployed server.js, set in app settings
   When relay is active, fetching goes through /api/proxy and TTS through
   /api/tts, so no CORS proxy is needed and MP3 works in every browser. */
const LS_RELAY_BASE = 'kakuyomu_relay_base'
const FAILED_CHECK_RETRY_MS = 5000
let localActive = false
let checking = null
let retryAfter = 0
let detectionVersion = 0

export function getRelayBase() {
  try {
    return (localStorage.getItem(LS_RELAY_BASE) || '').trim().replace(/\/+$/, '')
  } catch (e) {
    return ''
  }
}
export function setRelayBase(v) {
  try { localStorage.setItem(LS_RELAY_BASE, (v || '').trim()) } catch (e) { /* ignore */ }
  detectionVersion++
  checking = null
  localActive = false
  retryAfter = 0
}
export function isRelay() {
  return localActive
}
// full URL for a relay API path (same-origin or remote base)
export function relayUrl(path) {
  const base = getRelayBase()
  return base ? base + '/' + path.replace(/^\//, '') : path
}
export function detectRelay() {
  if (checking) return checking
  if (localActive || Date.now() < retryAfter) return Promise.resolve(localActive)
  const version = detectionVersion
  checking = (async () => {
    const ping = async (url) => {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 5000)
      try {
        const r = await fetch(url, { signal: ctrl.signal, cache: 'no-store' })
        clearTimeout(timer)
        return r.ok && (await r.text()) === 'ok'
      } catch (e) {
        clearTimeout(timer)
        return false
      }
    }
    const base = getRelayBase()
    const active = await ping(base ? base + '/api/ping' : 'api/ping')
    // A settings change supersedes this request; its callers join the new check.
    if (version !== detectionVersion) return detectRelay()
    localActive = active
    retryAfter = active ? 0 : Date.now() + FAILED_CHECK_RETRY_MS
    checking = null
    return localActive
  })()
  return checking
}
