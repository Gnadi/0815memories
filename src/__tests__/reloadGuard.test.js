import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { holdReload, requestReload, resetReloadGuard } from '../utils/reloadGuard'
import { useReloadGuard } from '../hooks/useReloadGuard'

// A new service worker used to reload the page the moment it took over, and
// a journal entry being written or an upload under way was lost with it.

let reload
let visibility

function setVisibility(state) {
  visibility = state
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  reload = vi.fn()
  resetReloadGuard(reload)
  visibility = 'visible'
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
})

describe('reloadGuard', () => {
  it('reloads at once when nothing is held', () => {
    requestReload()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('waits while something is held, even when the tab is hidden', () => {
    holdReload()
    requestReload()
    setVisibility('hidden')
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads once the work is done and nobody is looking', () => {
    const release = holdReload()
    requestReload()
    release()
    expect(reload).not.toHaveBeenCalled()
    setVisibility('hidden')
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('reloads when the last hold goes while the tab is already hidden', () => {
    const first = holdReload()
    const second = holdReload()
    requestReload()
    setVisibility('hidden')
    first()
    expect(reload).not.toHaveBeenCalled()
    second()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does nothing when a hold is released and no new version is waiting', () => {
    const release = holdReload()
    setVisibility('hidden')
    release()
    expect(reload).not.toHaveBeenCalled()
  })

  it('is held by a form while it is open and active', () => {
    const { rerender, unmount } = renderHook(({ active }) => useReloadGuard(active), {
      initialProps: { active: true },
    })
    requestReload()
    setVisibility('hidden')
    expect(reload).not.toHaveBeenCalled()

    rerender({ active: false })
    expect(reload).toHaveBeenCalledTimes(1)
    unmount()
  })
})
