/**
 * Holds the reload a new service worker asks for while someone is in the
 * middle of something a reload would lose.
 *
 * Every deploy activates its worker at once (src/sw.js says why), and the
 * page used to reload the moment it did: a journal entry being written, a
 * memory being put together or an upload under way was gone without a word.
 * Forms, editors and uploads now hold the reload while they are open. When a
 * new worker arrives with nothing held, the page reloads at once as before;
 * otherwise it reloads the next time the tab is hidden with nothing held,
 * which is when nobody is looking at it. Until then the page keeps running
 * the version it loaded, and a chunk the deploy removed is what
 * RouteErrorScreen's reload is for.
 */

const holds = new Set()
let reloadPending = false
let reload = () => window.location.reload()

function reloadIfIdle() {
  if (reloadPending && holds.size === 0 && document.visibilityState === 'hidden') reload()
}

/**
 * Hold the reload until the returned function is called.
 *
 * @returns {() => void}
 */
export function holdReload() {
  const token = {}
  holds.add(token)
  return () => {
    holds.delete(token)
    reloadIfIdle()
  }
}

/** What the service worker registration calls when a new worker took over. */
export function requestReload() {
  if (holds.size === 0) {
    reload()
    return
  }
  if (reloadPending) return
  reloadPending = true
  document.addEventListener('visibilitychange', reloadIfIdle)
}

/** For tests: replace the reload and forget any pending one. */
export function resetReloadGuard(fakeReload = () => window.location.reload()) {
  holds.clear()
  reloadPending = false
  reload = fakeReload
  document.removeEventListener('visibilitychange', reloadIfIdle)
}
