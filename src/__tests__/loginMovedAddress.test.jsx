import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'

/**
 * A family that moves to a new address keeps the old one for a year
 * (functions/slugs.js), and the login page sends visitors of the old one on.
 * Renaming the family used to move it and free the old address at once:
 * grandparents' bookmarks showed "family not found", and the next family to
 * take the address got their visitors and the password they typed.
 */

vi.mock('vite-react-ssg', () => ({ Head: () => null }))
vi.mock('../config/firebase', () => ({ db: { type: 'test' }, auth: null, functions: null }))
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    isAuthenticated: false, firebaseReady: true,
    loginAsViewer: vi.fn(), loginAsAdmin: vi.fn(), sendAdminPasswordReset: vi.fn(),
  }),
}))
vi.mock('../utils/familySlug', () => ({ getSubdomainSlug: () => null, subdomainUrl: () => 'unused' }))

const FAMILY = { id: 'family-1', familyName: 'The Millers', familySlug: 'the-miller-clan', loginPageMode: 'classic' }
vi.mock('../services/family', () => ({
  resolveFamilyBySlug: vi.fn(async (slug) => {
    if (slug === 'the-miller-clan') return FAMILY
    if (slug === 'the-millers') return { ...FAMILY, movedTo: 'the-miller-clan' }
    return null
  }),
  getFamilyPublic: vi.fn(async () => null),
}))

import LoginPage from '../pages/LoginPage'

function Where() {
  const { pathname, search } = useLocation()
  return <p data-testid="where">{pathname + search}</p>
}

function renderAt(entry) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Where />
      <Routes>
        <Route path="/family/:slug" element={<LoginPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('an address the family moved away from', () => {
  it('leads to the family at its new address', async () => {
    renderAt('/family/the-millers')
    expect(await screen.findByRole('heading', { name: /The Millers/ })).toBeInTheDocument()
    expect(screen.getByTestId('where')).toHaveTextContent('/family/the-miller-clan')
    expect(screen.queryByText(/not found/i)).not.toBeInTheDocument()
  })

  it('still says so for an address nobody holds', async () => {
    renderAt('/family/nobody')
    expect(await screen.findByText(/not found/i)).toBeInTheDocument()
    expect(screen.getByTestId('where')).toHaveTextContent('/family/nobody')
  })
})
