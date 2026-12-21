/**
 * The single-picture upload of the settings, the welcome page and the login
 * designer — src/components/admin/UploadWidget.jsx. A failed upload used to
 * clear the picture without a word.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '../i18n'

const uploadPublic = vi.hoisted(() => vi.fn())
const encryptAndUpload = vi.hoisted(() => vi.fn())
vi.mock('../utils/encryptedUpload', () => ({ uploadPublic, encryptAndUpload }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ encryptionKey: { fake: 'key' } }) }))
vi.mock('../utils/devLog', () => ({ devError: vi.fn() }))

import UploadWidget from '../components/admin/UploadWidget'

const pick = (container, size = 1024) => {
  const input = container.querySelector('input[type="file"]')
  const file = new File(['x'], 'header.jpg', { type: 'image/jpeg' })
  Object.defineProperty(file, 'size', { value: size })
  fireEvent.change(input, { target: { files: [file] } })
  return file
}

beforeEach(() => {
  uploadPublic.mockReset()
  encryptAndUpload.mockReset()
  URL.createObjectURL = vi.fn(() => 'blob:local')
  URL.revokeObjectURL = vi.fn()
})

describe('UploadWidget', () => {
  it('uploads a public picture unencrypted and hands back its address', async () => {
    uploadPublic.mockResolvedValue({ url: 'https://cdn/header.jpg', publicId: 'kaydo/public/fam/abc' })
    const onUpload = vi.fn()
    const { container } = render(<UploadWidget unencrypted onUpload={onUpload} />)
    const file = pick(container)
    await waitFor(() => expect(onUpload).toHaveBeenCalledWith('https://cdn/header.jpg', 'kaydo/public/fam/abc'))
    expect(uploadPublic).toHaveBeenCalledWith(file)
    expect(encryptAndUpload).not.toHaveBeenCalled()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:local')
  })

  it('says when a picture is too large, and keeps the one stored', async () => {
    uploadPublic.mockRejectedValue(Object.assign(new Error('too large'), { code: 'upload/too-large', size: 14 * 1024 * 1024, limit: 10 * 1024 * 1024 }))
    const onUpload = vi.fn()
    const { container } = render(<UploadWidget unencrypted currentUrl="https://cdn/old.jpg" onUpload={onUpload} />)
    pick(container, 14 * 1024 * 1024)
    expect(await screen.findByRole('alert')).toHaveTextContent(/14/)
    expect(container.querySelector('img').getAttribute('src')).toBe('https://cdn/old.jpg')
    expect(onUpload).not.toHaveBeenCalled()
  })

  it('says when an encrypted upload fails', async () => {
    encryptAndUpload.mockRejectedValue(new Error('Invalid signature'))
    const { container } = render(<UploadWidget onUpload={vi.fn()} />)
    pick(container)
    expect(await screen.findByRole('alert')).toHaveTextContent(/upload/i)
  })
})
