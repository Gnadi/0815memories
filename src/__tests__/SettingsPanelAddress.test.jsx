import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

/**
 * The family name and the family address are two things. Saving the name used
 * to derive a new address from it, so fixing a typo moved the family and broke
 * every link it had passed on. A new address is now its own step, confirmed,
 * and the settings show the address the family holds, not the one its
 * document asked for.
 */

const h = vi.hoisted(() => ({
  updateFamily: vi.fn(),
  isSlugAvailable: vi.fn(),
  waitForFamilyAddress: vi.fn(),
  address: 'the-millers',
  auth: { familyId: 'fam-1', isDemo: false },
}))

vi.mock('../config/firebase', () => ({ db: { type: 'test' }, functions: null }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => h.auth }))
vi.mock('../services/family', () => ({
  getFamily: async () => ({ familyName: 'The Millers', familySlug: 'the-millers' }),
  getFamilyAddress: async () => h.address,
  isSlugAvailable: h.isSlugAvailable,
  updateFamily: h.updateFamily,
  waitForFamilyAddress: h.waitForFamilyAddress,
}))
vi.mock('../components/admin/UploadWidget', () => ({ default: () => null }))
vi.mock('../components/admin/NasExportButton', () => ({ default: () => null }))
vi.mock('../components/admin/OptimizePhotosPanel', () => ({ default: () => null }))
vi.mock('../components/admin/MediaIndexPanel', () => ({ default: () => null }))
vi.mock('../components/admin/ManageAdminsPanel', () => ({ default: () => null }))
vi.mock('../components/admin/DeleteFamilyPanel', () => ({ default: () => null }))
vi.mock('../components/admin/DeleteAccountPanel', () => ({ default: () => null }))

import SettingsPanel from '../components/admin/SettingsPanel'

const renderPanel = () => render(<MemoryRouter><SettingsPanel /></MemoryRouter>)

describe('family name and address', () => {
  beforeEach(() => {
    h.address = 'the-millers'
    h.auth = { familyId: 'fam-1', isDemo: false }
    h.updateFamily.mockReset().mockResolvedValue()
    h.isSlugAvailable.mockReset().mockResolvedValue(true)
    h.waitForFamilyAddress.mockReset().mockImplementation(async (_id, slug) => slug)
    vi.stubGlobal('confirm', vi.fn(() => true))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('saves a new name without touching the address', async () => {
    renderPanel()
    const name = await screen.findByDisplayValue('The Millers')
    fireEvent.change(name, { target: { value: 'The Meyers' } })
    fireEvent.click(name.parentElement.querySelector('button'))
    await waitFor(() => expect(h.updateFamily).toHaveBeenCalledWith('fam-1', { familyName: 'The Meyers' }))
    expect(h.isSlugAvailable).not.toHaveBeenCalled()
    expect(await screen.findByText(/address stays the same/)).toBeInTheDocument()
    expect(screen.getByDisplayValue(/\/family\/the-millers$/)).toBeInTheDocument()
  })

  it('shows the address the family holds, not the one it asked for', async () => {
    h.address = null
    renderPanel()
    expect(await screen.findByDisplayValue(/\?family=fam-1$/)).toBeInTheDocument()
    expect(screen.queryByDisplayValue(/the-millers/)).not.toBeInTheDocument()
  })

  it('moves to a new address only when asked, and warns about the old one first', async () => {
    renderPanel()
    fireEvent.click(await screen.findByText('Change the address'))
    fireEvent.change(screen.getByLabelText('New address'), { target: { value: 'The Miller Clan' } })
    expect(screen.getByText(/New link: .*\/family\/the-miller-clan/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Change address' }))

    await waitFor(() => expect(h.updateFamily).toHaveBeenCalledWith('fam-1', { familySlug: 'the-miller-clan' }))
    expect(globalThis.confirm).toHaveBeenCalledWith(expect.stringMatching(/the-millers[\s\S]*for a year/))
    expect(await screen.findByText(/Address changed/)).toBeInTheDocument()
    expect(screen.getByDisplayValue(/\/family\/the-miller-clan$/)).toBeInTheDocument()
  })

  it('changes nothing when the warning is declined, or the address is taken', async () => {
    globalThis.confirm.mockReturnValue(false)
    renderPanel()
    fireEvent.click(await screen.findByText('Change the address'))
    fireEvent.change(screen.getByLabelText('New address'), { target: { value: 'the-miller-clan' } })
    fireEvent.click(screen.getByRole('button', { name: 'Change address' }))
    await waitFor(() => expect(globalThis.confirm).toHaveBeenCalled())
    expect(h.updateFamily).not.toHaveBeenCalled()

    h.isSlugAvailable.mockResolvedValue(false)
    fireEvent.click(screen.getByRole('button', { name: 'Change address' }))
    expect(await screen.findByText(/already taken/)).toBeInTheDocument()
    expect(h.updateFamily).not.toHaveBeenCalled()
  })

  it('says so when the new address has not gone through', async () => {
    h.waitForFamilyAddress.mockResolvedValue('the-millers')
    renderPanel()
    fireEvent.click(await screen.findByText('Change the address'))
    fireEvent.change(screen.getByLabelText('New address'), { target: { value: 'the-smiths' } })
    fireEvent.click(screen.getByRole('button', { name: 'Change address' }))
    expect(await screen.findByText(/not active yet/)).toBeInTheDocument()
    expect(screen.getByDisplayValue(/\/family\/the-millers$/)).toBeInTheDocument()
  })
})
