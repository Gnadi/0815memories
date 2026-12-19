/* The export finished with "Export complete!" whatever it had left out, and
   the dialog for deleting the family points at it as the backup to keep. What
   is missing has to be on screen, not only in a manifest nobody opens. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('../config/firebase', () => ({ db: {} }))
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ familyId: 'fam1', encryptionKey: {}, user: { uid: 'u1' } }),
}))
vi.mock('../services/family', () => ({ getFamily: async () => ({ familyName: 'Test' }) }))

const runNasExport = vi.fn()
vi.mock('../services/nasExport', () => ({
  runNasExport: (...a) => runNasExport(...a),
  exportFileName: () => 'Kaydo-Export-2026-12-19.zip',
}))

import NasExportButton from '../components/admin/NasExportButton'

function finishWith(result) {
  runNasExport.mockImplementation(async ({ onProgress }) => {
    onProgress({ phase: 'done', current: 1, total: 1 })
    return result
  })
}

beforeEach(() => {
  runNasExport.mockReset()
})

afterEach(() => {
  delete window.showSaveFilePicker
})

describe('NasExportButton', () => {
  it('says plainly that files are missing', async () => {
    finishWith({ mediaFiles: 8, failedDownloads: 2, stillSealed: 0 })
    render(<NasExportButton />)
    await userEvent.click(screen.getByRole('button', { name: /download full backup/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('2 of 10 media files could not be saved')
  })

  it('names the capsules and letters that are still sealed', async () => {
    finishWith({ mediaFiles: 3, failedDownloads: 0, stillSealed: 1 })
    render(<NasExportButton />)
    await userEvent.click(screen.getByRole('button', { name: /download full backup/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('1 capsule or letter is still sealed')
  })

  it('shows no warning for a complete backup', async () => {
    finishWith({ mediaFiles: 3, failedDownloads: 0, stillSealed: 0 })
    render(<NasExportButton />)
    await userEvent.click(screen.getByRole('button', { name: /download full backup/i }))
    expect(await screen.findByText(/check your downloads folder/i)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('asks where to save first, and streams into that file', async () => {
    const handle = {}
    window.showSaveFilePicker = vi.fn(async () => handle)
    finishWith({ mediaFiles: 0, failedDownloads: 0, stillSealed: 0 })
    render(<NasExportButton />)
    await userEvent.click(screen.getByRole('button', { name: /download full backup/i }))
    expect(window.showSaveFilePicker).toHaveBeenCalledWith(
      expect.objectContaining({ suggestedName: 'Kaydo-Export-2026-12-19.zip' })
    )
    expect(runNasExport).toHaveBeenCalledWith(expect.objectContaining({ fileHandle: handle }))
    expect(await screen.findByText(/in the file you chose/i)).toBeInTheDocument()
  })

  it('does nothing when the save dialog is closed', async () => {
    window.showSaveFilePicker = vi.fn(async () => { throw new DOMException('closed', 'AbortError') })
    render(<NasExportButton />)
    await userEvent.click(screen.getByRole('button', { name: /download full backup/i }))
    expect(runNasExport).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
