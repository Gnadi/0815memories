import { useEffect } from 'react'
import { holdReload } from '../utils/reloadGuard'

/**
 * Keep a new version of the app from reloading the page while `active`: for
 * a form, an editor or an upload whose work a reload would lose. See
 * utils/reloadGuard.js.
 */
export function useReloadGuard(active = true) {
  useEffect(() => (active ? holdReload() : undefined), [active])
}
