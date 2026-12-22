import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'
import { httpsCallable } from 'firebase/functions'
import { devError } from '../../utils/devLog'
import { db, functions } from '../../config/firebase'
import { useAuth } from '../../context/AuthContext'
import { Settings, Save, Copy, Check, Link, Image as ImageIcon, HardDrive, Camera, Palette } from 'lucide-react'
import { generateSlug } from '../../utils/familySlug'
import { getFamily, getFamilyAddress, isSlugAvailable, updateFamily, waitForFamilyAddress } from '../../services/family'
import UploadWidget from './UploadWidget'
import NasExportButton from './NasExportButton'
import OptimizePhotosPanel from './OptimizePhotosPanel'
import MediaIndexPanel from './MediaIndexPanel'
import ManageAdminsPanel from './ManageAdminsPanel'
import DeleteFamilyPanel from './DeleteFamilyPanel'
import DeleteAccountPanel from './DeleteAccountPanel'

export default function SettingsPanel() {
  const { familyId, isDemo } = useAuth()
  const { t } = useTranslation('settings')
  const navigate = useNavigate()
  const { hash } = useLocation()
  const [newPassword, setNewPassword] = useState('')
  const [familyName, setFamilyName] = useState('')
  // The address the family holds, not the one its document asks for.
  const [familySlug, setFamilySlug] = useState('')
  const [addressDraft, setAddressDraft] = useState('')
  const [loginHeaderImage, setLoginHeaderImage] = useState('')
  const [memoryCardStyle, setMemoryCardStyle] = useState('modern')
  const [loginPageMode, setLoginPageMode] = useState('classic')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [copied, setCopied] = useState(false)

  const shareLink = familySlug
    ? `${window.location.origin}/family/${familySlug}`
    : familyId
      ? `${window.location.origin}/?family=${familyId}`
      : ''

  useEffect(() => {
    if (!familyId || !db) return
    async function loadFamily() {
      const data = await getFamily(familyId)
      if (data) {
        setFamilyName(data.familyName || '')
        const address = (await getFamilyAddress(familyId, data.familySlug)) || ''
        setFamilySlug(address)
        setAddressDraft(address)
        setLoginHeaderImage(data.loginHeaderImage || '')
        const style = data.memoryCardStyle
        setMemoryCardStyle(style === 'classic' || style === 'polaroid' ? style : 'modern')
        const pageMode = data.loginPageMode
        setLoginPageMode(pageMode === 'theme' || pageMode === 'custom' ? pageMode : 'classic')
      }
    }
    loadFamily()
  }, [familyId])

  // The home page's suggestion of a login photo links here.
  useEffect(() => {
    if (hash !== '#login-image') return
    document.getElementById('login-image')?.scrollIntoView({ block: 'center' })
  }, [hash])

  const handleSavePassword = async (e) => {
    e.preventDefault()
    // Mirrors setSharedPassword in functions/index.js.
    if (!newPassword || newPassword.length < 8) {
      setMessage(t('password.tooShort'))
      return
    }
    if (!familyId) {
      setMessage(t('password.noFamily'))
      return
    }
    // The hash is the setSharedPassword function's to write, and there are no
    // viewers to let in.
    if (isDemo) {
      setMessage(t('demo:unavailable'))
      return
    }

    setSaving(true)
    try {
      // Hashed and stored server-side. The hash lands in a subcollection no
      // client can read, and the call revokes every viewer session signed in
      // with the old password.
      await httpsCallable(functions, 'setSharedPassword')({
        familyId,
        password: newPassword,
      })
      setNewPassword('')
      setMessage(t('password.updated'))
      setTimeout(() => setMessage(''), 3000)
    } catch (err) {
      // The code matters here. A callable that is not reachable at all shows up
      // in the browser as a CORS error and as 'internal' here, which is a very
      // different problem from being refused — and "Failed to update password"
      // for both sends you looking in the wrong place.
      devError('setSharedPassword failed:', err?.code, err?.message)
      setMessage(
        err?.code === 'functions/permission-denied'
          ? t('password.notAdmin')
          : `${t('password.updateFailed')} (${err?.code || 'unknown'})`,
      )
    } finally {
      setSaving(false)
    }
  }

  // The name only. It used to set the address too, so fixing a typo moved the
  // family to a new address and broke every link the family had passed on.
  const handleSaveFamilyName = async () => {
    if (!familyName || !familyId) return
    setSaving(true)
    try {
      await updateFamily(familyId, { familyName })
      setMessage(t('familyName.updated'))
      setTimeout(() => setMessage(''), 3000)
    } catch {
      setMessage(t('familyName.updateFailed'))
    } finally {
      setSaving(false)
    }
  }

  // Moving to a new address is its own step, asked for and confirmed. The old
  // one forwards for a year (functions/slugs.js).
  const handleSaveAddress = async (e) => {
    e.preventDefault()
    if (!familyId || saving) return
    // No Cloud Function claims addresses in the demo.
    if (isDemo) {
      setMessage(t('demo:unavailable'))
      return
    }
    const next = generateSlug(addressDraft)
    if (!next) {
      setMessage(t('address.invalid'))
      return
    }
    if (next === familySlug) return

    setSaving(true)
    try {
      if (!(await isSlugAvailable(next, familyId))) {
        setMessage(t('address.taken'))
        return
      }
      if (familySlug && !confirm(t('address.confirm', { next, previous: familySlug }))) return
      await updateFamily(familyId, { familySlug: next })
      const address = await waitForFamilyAddress(familyId, next)
      if (address === next) {
        setFamilySlug(next)
        setAddressDraft(next)
        setMessage(t('address.updated'))
      } else {
        setMessage(t('address.notYet'))
      }
    } catch {
      setMessage(t('address.updateFailed'))
    } finally {
      setSaving(false)
    }
  }

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareLink)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Fallback for older browsers
      const input = document.createElement('input')
      input.value = shareLink
      document.body.appendChild(input)
      input.select()
      document.execCommand('copy')
      document.body.removeChild(input)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  const handleSelectCardStyle = async (style) => {
    if (!familyId || saving) return
    if (style !== 'modern' && style !== 'classic' && style !== 'polaroid') return
    if (style === memoryCardStyle) return
    setSaving(true)
    const previous = memoryCardStyle
    setMemoryCardStyle(style)
    try {
      await updateFamily(familyId, { memoryCardStyle: style })
      const messages = {
        classic: t('cardStyle.switchedClassic'),
        polaroid: t('cardStyle.switchedPolaroid'),
        modern: t('cardStyle.switchedModern'),
      }
      setMessage(messages[style])
      setTimeout(() => setMessage(''), 3000)
    } catch {
      setMemoryCardStyle(previous)
      setMessage(t('cardStyle.updateFailed'))
    } finally {
      setSaving(false)
    }
  }

  const handleLoginImageUpload = async (url, publicId) => {
    if (!familyId) return
    try {
      await updateFamily(familyId, { loginHeaderImage: url, loginHeaderImagePublicId: publicId })
      setLoginHeaderImage(url)
      setMessage(url ? t('loginImage.updated') : t('loginImage.removed'))
      setTimeout(() => setMessage(''), 3000)
    } catch {
      setMessage(t('loginImage.saveFailed'))
    }
  }

  return (
    <div className="bg-warm-white rounded-2xl p-4 lg:p-6 shadow-sm">
      <div className="flex items-center gap-2 mb-6">
        <Settings className="w-5 h-5 text-kaydo" />
        <h2 className="text-lg font-bold text-bark">{t('panel.title')}</h2>
      </div>

      {message && (
        <p className="text-sm text-kaydo bg-cream-dark px-4 py-2 rounded-lg mb-4">
          {message}
        </p>
      )}

      {/* Login page header image */}
      <div id="login-image" className="mb-6 scroll-mt-24">
        <label className="block text-sm font-medium text-bark mb-1.5">
          <div className="flex items-center gap-1.5">
            <ImageIcon className="w-4 h-4" />
            {t('loginImage.label')}
          </div>
        </label>
        <p className="text-xs text-bark-muted mb-3">
          {t('loginImage.description')}
        </p>
        <UploadWidget onUpload={handleLoginImageUpload} currentUrl={loginHeaderImage} unencrypted />
      </div>

      {/* Login page designer */}
      <div className="mb-6">
        <label className="block text-sm font-medium text-bark mb-1.5">
          <div className="flex items-center gap-1.5">
            <Palette className="w-4 h-4" />
            {t('loginDesigner.title')}
            {loginPageMode !== 'classic' && (
              <span className="ml-1 text-xs font-semibold text-kaydo bg-cream-dark px-2 py-0.5 rounded-full">
                {loginPageMode === 'theme'
                  ? t('loginDesigner.badgeTheme')
                  : t('loginDesigner.badgeCustom')}
              </span>
            )}
          </div>
        </label>
        <p className="text-xs text-bark-muted mb-3">
          {t('loginDesigner.teaser')}
        </p>
        <button
          type="button"
          onClick={() => navigate('/settings/login-designer')}
          className="btn-kaydo flex items-center gap-1.5 text-sm px-4"
        >
          <Palette className="w-4 h-4" />
          {t('loginDesigner.openDesigner')}
        </button>
      </div>

      {/* Share link */}
      {shareLink && (
        <div className="mb-6">
          <label className="block text-sm font-medium text-bark mb-1.5">
            <div className="flex items-center gap-1.5">
              <Link className="w-4 h-4" />
              {t('shareLink.label')}
            </div>
          </label>
          <p className="text-xs text-bark-muted mb-3">
            {t('shareLink.description')}
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              value={shareLink}
              readOnly
              className="flex-1 min-w-0 px-4 py-2.5 bg-cream-dark rounded-xl text-bark text-base outline-none select-all"
            />
            <button
              type="button"
              onClick={handleCopyLink}
              className="btn-kaydo flex items-center gap-1.5 text-sm px-4"
            >
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copied ? t('shareLink.copied') : t('shareLink.copy')}
            </button>
          </div>
          <details className="mt-3">
            <summary className="text-sm text-kaydo cursor-pointer">{t('address.change')}</summary>
            <form onSubmit={handleSaveAddress} className="mt-2">
              <p className="text-xs text-bark-muted mb-2">{t('address.description')}</p>
              <label htmlFor="family-address" className="block text-sm font-medium text-bark mb-1.5">
                {t('address.label')}
              </label>
              <div className="flex gap-2">
                <input
                  id="family-address"
                  type="text"
                  value={addressDraft}
                  onChange={(e) => setAddressDraft(e.target.value)}
                  autoCapitalize="none"
                  spellCheck={false}
                  className="flex-1 min-w-0 px-4 py-2.5 bg-cream-dark rounded-xl text-bark text-base outline-none focus:ring-2 focus:ring-kaydo/30"
                />
                <button type="submit" disabled={saving} className="btn-kaydo text-sm px-4">
                  {t('address.save')}
                </button>
              </div>
              {generateSlug(addressDraft) && generateSlug(addressDraft) !== familySlug && (
                <p className="text-xs text-bark-muted mt-2 break-all">
                  {t('address.preview', { url: `${window.location.origin}/family/${generateSlug(addressDraft)}` })}
                </p>
              )}
            </form>
          </details>
        </div>
      )}

      {/* Change shared password */}
      <form onSubmit={handleSavePassword} className="mb-6">
        <label htmlFor="settings-family-password" className="block text-sm font-medium text-bark mb-1.5">
          {t('password.label')}
        </label>
        <p className="text-xs text-bark-muted mb-3">
          {t('password.description')}
        </p>
        <div className="flex gap-2">
          <input
            id="settings-family-password"
            type="text"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder={t('password.placeholder')}
            className="flex-1 min-w-0 px-4 py-2.5 bg-cream-dark rounded-xl text-bark text-base placeholder-bark-muted outline-none focus:ring-2 focus:ring-kaydo/30"
          />
          <button
            type="submit"
            disabled={saving}
            className="btn-kaydo flex items-center gap-1.5 text-sm px-4"
          >
            <Save className="w-4 h-4" />
            {t('common:buttons.save')}
          </button>
        </div>
      </form>

      {/* Family name */}
      <div>
        <label htmlFor="family-name" className="block text-sm font-medium text-bark mb-1.5">
          {t('familyName.label')}
        </label>
        <p className="text-xs text-bark-muted mb-3">{t('familyName.description')}</p>
        <div className="flex gap-2">
          <input
            id="family-name"
            type="text"
            value={familyName}
            onChange={(e) => setFamilyName(e.target.value)}
            placeholder={t('familyName.placeholder')}
            className="flex-1 min-w-0 px-4 py-2.5 bg-cream-dark rounded-xl text-bark text-base placeholder-bark-muted outline-none focus:ring-2 focus:ring-kaydo/30"
          />
          <button
            type="button"
            onClick={handleSaveFamilyName}
            disabled={saving}
            className="btn-kaydo flex items-center gap-1.5 text-sm px-4"
          >
            <Save className="w-4 h-4" />
            {t('common:buttons.save')}
          </button>
        </div>
      </div>

      {/* Manage Admins */}
      <ManageAdminsPanel />

      {/* Memory card style */}
      <div className="mt-6 pt-6 border-t border-cream-dark">
        <label className="block text-sm font-medium text-bark mb-1.5">
          <div className="flex items-center gap-1.5">
            <Camera className="w-4 h-4" />
            {t('cardStyle.label')}
          </div>
        </label>
        <p className="text-xs text-bark-muted mb-3">
          {t('cardStyle.description')}
        </p>
        <div className="grid grid-cols-3 gap-3">
          <CardStylePreview
            label={t('cardStyle.modern')}
            description={t('cardStyle.modernDesc')}
            selected={memoryCardStyle === 'modern'}
            disabled={saving}
            onSelect={() => handleSelectCardStyle('modern')}
            preview={<ModernPreview />}
          />
          <CardStylePreview
            label={t('cardStyle.classic')}
            description={t('cardStyle.classicDesc')}
            selected={memoryCardStyle === 'classic'}
            disabled={saving}
            onSelect={() => handleSelectCardStyle('classic')}
            preview={<ClassicPreview />}
          />
          <CardStylePreview
            label={t('cardStyle.polaroid')}
            description={t('cardStyle.polaroidDesc')}
            selected={memoryCardStyle === 'polaroid'}
            disabled={saving}
            onSelect={() => handleSelectCardStyle('polaroid')}
            preview={<PolaroidPreview label={t('cardStyle.previewMemory')} />}
          />
        </div>
        {memoryCardStyle === 'polaroid' && (
          <p className="text-xs text-bark-muted mt-3">
            {t('cardStyle.polaroidTip')}
          </p>
        )}
      </div>

      {/* NAS Export / Backup */}
      <div className="mt-6 pt-6 border-t border-cream-dark">
        <label className="block text-sm font-medium text-bark mb-1.5">
          <div className="flex items-center gap-1.5">
            <HardDrive className="w-4 h-4" />
            {t('export.label')}
          </div>
        </label>
        <p className="text-xs text-bark-muted mb-3">
          {t('export.description')}
        </p>
        <NasExportButton />
      </div>

      {/* One-off thumbnail migration for photos predating thumbnails */}
      <OptimizePhotosPanel />

      {/* Notes on older posts which stored files they use, so files nobody
          needs can be told apart (docs/plan-media-lifecycle.md, phase 5). */}
      <MediaIndexPanel />

      {/* Last, and below the backup: what it deletes cannot be brought back. */}
      <DeleteFamilyPanel />
      <DeleteAccountPanel />
    </div>
  )
}

function CardStylePreview({ label, description, selected, disabled, onSelect, preview }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={disabled}
      className={`text-left rounded-2xl border-2 p-3 transition-all ${
        selected
          ? 'border-kaydo bg-cream shadow-sm'
          : 'border-cream-dark bg-warm-white hover:border-kaydo/50'
      } ${disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
      aria-pressed={selected}
    >
      <div className="h-28 mb-2 rounded-xl overflow-hidden bg-cream-dark/40 flex items-center justify-center">
        {preview}
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-bark">{label}</span>
        {selected && <Check className="w-4 h-4 text-kaydo" />}
      </div>
      <p className="text-xs text-bark-muted mt-0.5">{description}</p>
    </button>
  )
}

function ModernPreview() {
  return (
    <div className="bg-warm-white rounded-lg shadow-sm w-20">
      <div className="aspect-square bg-kaydo-light/50 rounded-t-lg" />
      <div className="px-2 py-1.5">
        <div className="h-1 w-10 bg-kaydo rounded-full" />
        <div className="h-1 w-14 bg-bark-muted/50 rounded-full mt-1" />
      </div>
    </div>
  )
}

function PolaroidPreview({ label }) {
  return (
    <div
      className="bg-warm-white shadow-md w-20"
      style={{ transform: 'rotate(-1.2deg)', padding: '4px 4px 18px' }}
    >
      <div className="aspect-square bg-kaydo-light/60" />
      <p className="text-[7px] text-bark text-center mt-1 font-display tracking-wide">{label}</p>
    </div>
  )
}

function ClassicPreview() {
  return (
    <div className="bg-bark rounded-sm shadow-md p-1 w-20" style={{ transform: 'rotate(-1.2deg)' }}>
      <div className="flex items-center justify-between gap-0.5 px-0.5 pt-0.5">
        <span className="block h-0.5 w-1 bg-cream/80 rounded-[1px]" />
        <span className="block h-0.5 w-6 bg-cream/70 rounded-[1px]" />
        <span className="block h-0.5 w-1 bg-cream/80 rounded-[1px]" />
      </div>
      <div className="flex justify-between px-0.5 py-0.5">
        {Array.from({ length: 6 }).map((_, i) => (
          <span key={i} className="block w-1 h-0.5 rounded-[1px] bg-cream/80" />
        ))}
      </div>
      <div className="aspect-square bg-kaydo-light/60 mx-0.5" />
      <div className="flex justify-between px-0.5 py-0.5">
        {Array.from({ length: 6 }).map((_, i) => (
          <span key={i} className="block w-1 h-0.5 rounded-[1px] bg-cream/80" />
        ))}
      </div>
      <div className="flex items-center justify-between gap-0.5 px-0.5 pb-0.5">
        <span className="block h-0.5 w-1 bg-cream/80 rounded-[1px]" />
        <span className="block h-0.5 w-7 bg-cream/60 rounded-[1px]" />
        <span className="block h-0.5 w-1 bg-cream/80 rounded-[1px]" />
      </div>
    </div>
  )
}
