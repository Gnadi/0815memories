import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

/**
 * The home page's hint to an admin whose family has no shared password. A new
 * family has none, nobody else can get in until it does, and the only place
 * to set it was under the settings.
 */

const hasSharedPassword = vi.hoisted(() => vi.fn())
vi.mock('../services/sharedPassword', () => ({ hasSharedPassword }))

import { useSharedPasswordHint, markSharedPasswordSet } from '../hooks/useSharedPasswordHint'
import SharedPasswordHint from '../components/home/SharedPasswordHint'

function Home({ familyId = 'fam1', enabled = true }) {
  const hint = useSharedPasswordHint(familyId, enabled)
  return hint.show ? <SharedPasswordHint snooze={hint.snooze} /> : <p>no hint</p>
}

const renderHome = (props) => render(<MemoryRouter><Home {...props} /></MemoryRouter>)
const TITLE = 'Set a shared password'

describe('the shared password hint', () => {
  beforeEach(() => {
    window.localStorage.clear()
    hasSharedPassword.mockReset()
  })

  it('leads an admin without a password to the welcome steps', async () => {
    hasSharedPassword.mockResolvedValue(false)
    renderHome()
    expect(await screen.findByRole('heading', { name: TITLE })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Set the password' })).toHaveAttribute('href', '/welcome?step=password')
    expect(hasSharedPassword).toHaveBeenCalledWith('fam1')
  })

  it('stays away once there is a password, and does not ask again on this device', async () => {
    hasSharedPassword.mockResolvedValue(true)
    const { unmount } = renderHome()
    await waitFor(() => expect(hasSharedPassword).toHaveBeenCalledOnce())
    expect(screen.queryByRole('heading', { name: TITLE })).not.toBeInTheDocument()
    unmount()

    renderHome()
    await act(async () => {})
    expect(hasSharedPassword).toHaveBeenCalledOnce()
  })

  it('asks nothing once a password was set here', async () => {
    markSharedPasswordSet('fam1')
    renderHome()
    await act(async () => {})
    expect(hasSharedPassword).not.toHaveBeenCalled()
    expect(screen.getByText('no hint')).toBeInTheDocument()
  })

  it('goes for a week on "Not now", without asking in that time', async () => {
    hasSharedPassword.mockResolvedValue(false)
    const { unmount } = renderHome()
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }))
    expect(screen.queryByRole('heading', { name: TITLE })).not.toBeInTheDocument()
    unmount()

    hasSharedPassword.mockClear()
    renderHome()
    await act(async () => {})
    expect(hasSharedPassword).not.toHaveBeenCalled()
  })

  it('shows nothing when the server cannot be asked, or for anyone it is not for', async () => {
    hasSharedPassword.mockRejectedValue(new Error('offline'))
    renderHome()
    await act(async () => {})
    expect(screen.getByText('no hint')).toBeInTheDocument()

    hasSharedPassword.mockClear()
    renderHome({ familyId: 'fam2', enabled: false })
    await act(async () => {})
    expect(hasSharedPassword).not.toHaveBeenCalled()
  })
})
