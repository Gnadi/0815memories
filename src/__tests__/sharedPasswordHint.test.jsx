import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

/**
 * The home page's hint to an admin whose family has no shared password. A new
 * family has none, nobody else can get in until it does, and the only place
 * to set it was under the settings. It reads the family document, which the
 * home page listens to anyway, and asks the server nothing.
 */

const family = vi.hoisted(() => ({ current: {} }))
const subscribeFamily = vi.hoisted(() => vi.fn())

vi.mock('../config/firebase', () => ({ db: { type: 'test' } }))
vi.mock('../services/family', () => ({ subscribeFamily }))

import { useSharedPasswordHint } from '../hooks/useSharedPasswordHint'
import SharedPasswordHint from '../components/home/SharedPasswordHint'

function Home({ enabled = true }) {
  const hint = useSharedPasswordHint('fam1', enabled)
  return hint.show ? <SharedPasswordHint snooze={hint.snooze} /> : <p>no hint</p>
}

const renderHome = (props) => render(<MemoryRouter><Home {...props} /></MemoryRouter>)
const TITLE = 'Set a shared password'

describe('the shared password hint', () => {
  beforeEach(() => {
    window.localStorage.clear()
    family.current = { familyName: 'The Millers', needsSharedPassword: true }
    subscribeFamily.mockReset().mockImplementation((familyId, onData) => {
      onData(family.current)
      return () => {}
    })
  })

  it('leads an admin of a family without a password to the welcome steps', () => {
    renderHome()
    expect(screen.getByRole('heading', { name: TITLE })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Set the password' })).toHaveAttribute('href', '/welcome?step=password')
  })

  it('stays away once the password is set, and from families older than the mark', () => {
    family.current = { familyName: 'The Millers' }
    renderHome()
    expect(screen.getByText('no hint')).toBeInTheDocument()
  })

  it('goes for a week on "Not now"', () => {
    const { unmount } = renderHome()
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    expect(screen.queryByRole('heading', { name: TITLE })).not.toBeInTheDocument()
    unmount()
    renderHome()
    expect(screen.getByText('no hint')).toBeInTheDocument()
  })

  it('reads nothing for anyone it is not for', () => {
    renderHome({ enabled: false })
    expect(subscribeFamily).not.toHaveBeenCalled()
    expect(screen.getByText('no hint')).toBeInTheDocument()
  })
})
