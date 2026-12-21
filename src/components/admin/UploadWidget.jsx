import { useState, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { X, Image as ImageIcon } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { encryptAndUpload, uploadPublic } from '../../utils/encryptedUpload'
import { uploadErrorMessage } from '../../hooks/useMediaUploader'
import { devError } from '../../utils/devLog'

/**
 * Pass unencrypted={true} for public-facing images (e.g. login header)
 * that must be viewable without decryption.
 */
export default function UploadWidget({ onUpload, currentUrl, unencrypted = false }) {
  const { encryptionKey } = useAuth()
  const { t } = useTranslation('settings')
  const { t: tCommon } = useTranslation('common')
  const [uploading, setUploading] = useState(false)
  const [preview, setPreview] = useState(currentUrl || '')
  const [error, setError] = useState('')
  const fileInputRef = useRef(null)

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return

    // Show local preview immediately; the picture it replaces comes back if
    // the upload fails, since it is still the one stored.
    const before = preview
    const local = URL.createObjectURL(file)
    setPreview(local)
    setError('')
    setUploading(true)

    try {
      const { url, publicId } = unencrypted
        ? await uploadPublic(file)
        : await encryptAndUpload(file, encryptionKey)
      setPreview(url)
      onUpload(url, publicId)
    } catch (err) {
      devError('Upload failed:', err)
      setPreview(before)
      // Said, not just undone: a picture that silently vanishes reads as a
      // missed click, and the same too-large photo is picked again.
      setError(uploadErrorMessage(err, tCommon))
    } finally {
      URL.revokeObjectURL(local)
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleRemove = () => {
    setPreview('')
    onUpload('', '')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  return (
    <div className="relative">
      {preview ? (
        <div className="relative rounded-xl overflow-hidden">
          <img src={preview} alt={t('upload.previewAlt')} className="w-full h-48 object-cover" />
          {uploading && (
            <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
              <div className="w-8 h-8 border-3 border-white border-t-transparent rounded-full animate-spin" />
            </div>
          )}
          <button
            aria-label={t('common:a11y.removePhoto')}
            type="button"
            onClick={handleRemove}
            className="absolute top-2 right-2 w-8 h-8 bg-black/50 rounded-full flex items-center justify-center text-white hover:bg-black/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="w-full h-48 border-2 border-dashed border-bark-muted rounded-xl flex flex-col items-center justify-center gap-2 hover:border-kaydo hover:bg-cream-dark/50 transition-colors"
        >
          {uploading ? (
            <div className="w-8 h-8 border-3 border-kaydo border-t-transparent rounded-full animate-spin" />
          ) : (
            <>
              <ImageIcon className="w-8 h-8 text-bark-muted" />
              <span className="text-sm text-bark-muted">{t('upload.clickToUpload')}</span>
            </>
          )}
        </button>
      )}

      {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
      />
    </div>
  )
}
