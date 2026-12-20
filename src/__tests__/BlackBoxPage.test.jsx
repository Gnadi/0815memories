/* The Vault for a viewer, and the legacy check-in for an admin who did not
   seal the capsule. A viewer — a grandparent, or the child a capsule was
   written for — reads the capsules that have opened and changes nothing; an
   admin keeps only their own legacy capsule closed. */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

let auth
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('../components/layout/Sidebar', () => ({ default: () => null }))
vi.mock('../components/layout/MobileHeader', () => ({ default: () => null }))
vi.mock('../hooks/useKids', () => ({ useKids: () => ({ kids: [] }) }))

const useBlackBox = vi.fn()
vi.mock('../hooks/useBlackBox', async (importOriginal) => ({
  ...(await importOriginal()),
  useBlackBox: (...a) => useBlackBox(...a),
}))

import BlackBoxPage from '../pages/BlackBoxPage'

const inAYear = { toDate: () => new Date(Date.now() + 300 * 86_400_000) }
const hasMenu = () => screen.queryAllByRole('button').some((b) => b.querySelector('.lucide-ellipsis-vertical'))
const legacy = (createdBy) => ({ id: createdBy, title: 'For Emma', triggerType: 'legacy', unlockDate: inAYear, createdBy })

function renderPage(boxes) {
  useBlackBox.mockReturnValue({ boxes, loading: false, deleteBox: vi.fn(), fetchContent: vi.fn(), checkIn: vi.fn() })
  return render(<MemoryRouter><BlackBoxPage /></MemoryRouter>)
}

beforeEach(() => {
  useBlackBox.mockReset()
})

describe('BlackBoxPage for a viewer', () => {
  beforeEach(() => {
    auth = { isAdmin: false, familyId: 'fam-1', encryptionKey: {}, user: null }
  })

  it('asks for the opened capsules only, and offers nothing to seal', () => {
    renderPage([])
    expect(useBlackBox).toHaveBeenCalledWith('fam-1', {}, { openOnly: true })
    expect(screen.getByText(/No capsule has opened yet/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /preserve|seal|create/i })).toBeNull()
  })

  it('shows an opened capsule without the menu to delete it', () => {
    renderPage([{ id: 'b1', title: 'For Emma', triggerType: 'specificDate', unlockDate: { toDate: () => new Date(2020, 0, 1) } }])
    expect(screen.getByText('For Emma')).toBeInTheDocument()
    expect(hasMenu()).toBe(false)
  })
})

describe('BlackBoxPage for an admin', () => {
  beforeEach(() => {
    auth = { isAdmin: true, familyId: 'fam-1', encryptionKey: {}, user: { uid: 'uid-me' } }
  })

  it('offers the check-in on a legacy capsule they sealed', () => {
    renderPage([legacy('uid-me')])
    expect(useBlackBox).toHaveBeenCalledWith('fam-1', {}, { openOnly: false })
    expect(screen.getByRole('button', { name: /still here/i })).toBeInTheDocument()
    expect(hasMenu()).toBe(true)
  })

  it('does not offer it on another admin\'s, and says who can', () => {
    renderPage([legacy('uid-partner')])
    expect(screen.queryByRole('button', { name: /still here/i })).toBeNull()
    expect(screen.getByText(/unless the admin who sealed it checks in/)).toBeInTheDocument()
  })
})
