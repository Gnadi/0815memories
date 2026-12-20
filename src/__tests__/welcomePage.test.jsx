import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'

/**
 * The steps a new family is led through after "Create family". A new family
 * has no shared password, and the only place to set one was the settings, so
 * nobody but the founder could get in. Every step can be skipped.
 */

const setSharedPassword = vi.hoisted(() => vi.fn())
const updateFamily = vi.hoisted(() => vi.fn())
const skyDraft = vi.hoisted(() => ({ current: null }))
// The address the family holds in the registry, which is what the link uses.
const held = vi.hoisted(() => ({ address: 'the-millers' }))

vi.mock('vite-react-ssg', () => ({ Head: () => null }))
vi.mock('../config/firebase', () => ({ db: { type: 'test' }, auth: null, functions: null }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ familyId: 'fam1', isAdmin: true, isDemo: false }) }))
vi.mock('../services/family', () => ({
  getFamily: async () => ({ familyName: 'The Millers', familySlug: 'the-millers' }),
  getFamilyAddress: async () => held.address,
  updateFamily,
}))
vi.mock('../services/sharedPassword', () => ({ MIN_SHARED_PASSWORD_LENGTH: 8, setSharedPassword }))
vi.mock('../utils/sky/skyDraft', () => ({ loadSkyDraft: () => skyDraft.current }))
vi.mock('../components/admin/UploadWidget', () => ({
  default: ({ onUpload }) => <button type="button" onClick={() => onUpload('https://img/x.jpg', 'x')}>upload</button>,
}))

import WelcomePage from '../pages/WelcomePage'

function Where() {
  const location = useLocation()
  return <p data-testid="where">{location.pathname}{location.search}|{JSON.stringify(location.state)}</p>
}

const renderPage = (entry = '/welcome') => render(
  <MemoryRouter initialEntries={[entry]}>
    <Routes>
      <Route path="/welcome" element={<WelcomePage />} />
      <Route path="*" element={<Where />} />
    </Routes>
  </MemoryRouter>,
)

const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next' }))

describe('the welcome steps', () => {
  beforeEach(() => {
    skyDraft.current = null
    held.address = 'the-millers'
    setSharedPassword.mockReset().mockResolvedValue()
    updateFamily.mockReset().mockResolvedValue()
  })

  it('stores a login photo and offers the editor, which leads back here', () => {
    renderPage()
    expect(screen.getByText('Step 1 of 4')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'upload' }))
    expect(updateFamily).toHaveBeenCalledWith('fam1', { loginHeaderImage: 'https://img/x.jpg', loginHeaderImagePublicId: 'x' })
    fireEvent.click(screen.getByRole('button', { name: 'Open the editor' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/settings/login-designer?from=welcome')
  })

  it('comes back from the editor at the password step', () => {
    renderPage('/welcome?step=password')
    expect(screen.getByText('Step 2 of 4')).toBeInTheDocument()
    expect(screen.getByLabelText('Shared password')).toBeInTheDocument()
  })

  it('does not jump past the password by address', () => {
    renderPage('/welcome?step=photo')
    expect(screen.getByText('Step 1 of 4')).toBeInTheDocument()
  })

  it('sets the password, then shares the link on WhatsApp and shows the password apart', async () => {
    renderPage()
    next()
    fireEvent.change(screen.getByLabelText('Shared password'), { target: { value: 'short' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save password' }))
    expect(screen.getByRole('alert')).toHaveTextContent('at least 8 characters')
    expect(setSharedPassword).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Shared password'), { target: { value: 'sunny garden 42' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save password' }))
    await screen.findByText('Invite your family')
    expect(setSharedPassword).toHaveBeenCalledWith('fam1', 'sunny garden 42')

    const whatsapp = screen.getByRole('link', { name: 'Share the link on WhatsApp' })
    await waitFor(() => expect(whatsapp.getAttribute('href')).toContain(encodeURIComponent('/family/the-millers')))
    // The password never goes into the wa.me address.
    expect(whatsapp.getAttribute('href')).not.toContain('sunny')
    expect(screen.getByText('sunny garden 42')).toBeInTheDocument()
  })

  it('shares the address the family holds, not the one it asked for', async () => {
    // Another family signing up at the same moment won "the-millers"; this one
    // kept no address, and a link to "the-millers" would lead to the other.
    held.address = null
    renderPage('/welcome?step=password')
    fireEvent.click(screen.getByRole('button', { name: 'Later' }))
    const whatsapp = await screen.findByRole('link', { name: 'Share the link on WhatsApp' })
    await waitFor(() => expect(whatsapp.getAttribute('href')).toContain(encodeURIComponent('/?family=fam1')))
    expect(whatsapp.getAttribute('href')).not.toContain('the-millers')
  })

  it('keeps going without a password, and says one is still needed', async () => {
    renderPage('/welcome?step=password')
    fireEvent.click(screen.getByRole('button', { name: 'Later' }))
    expect(await screen.findByText(/set a shared password in the settings/)).toBeInTheDocument()
    expect(screen.queryByText('Copy password')).not.toBeInTheDocument()
  })

  it('opens the form for the first photo on the home page', async () => {
    renderPage('/welcome?step=password')
    fireEvent.click(screen.getByRole('button', { name: 'Later' }))
    next()
    fireEvent.click(screen.getByRole('button', { name: 'Upload a photo' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/home|{"postMemory":true}')
  })

  it('can be skipped as a whole, to a waiting birth sky first', () => {
    skyDraft.current = { name: 'Lena' }
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Skip setup' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/birth-sky/continue')
  })
})
