import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { KeyRound, Send, ImagePlus, Copy, Check, Share2, Palette } from 'lucide-react'
import AuthPageLayout from '../components/auth/AuthPageLayout'
import UploadWidget from '../components/admin/UploadWidget'
import { useAuth } from '../context/AuthContext'
import { getFamily, getFamilyAddress, updateFamily } from '../services/family'
import { MIN_SHARED_PASSWORD_LENGTH, setSharedPassword } from '../services/sharedPassword'
import { loadSkyDraft } from '../utils/sky/skyDraft'
import { devError } from '../utils/devLog'

const STEPS = ['design', 'password', 'invite', 'photo']

/**
 * The first minutes of a new family, straight after "Create family": dress
 * the login page the family will see, set the shared password, send the link
 * to the family, post the first photo.
 *
 * A new family has no shared password, so nobody but its founder can get in,
 * and the password used to be set only under the settings. Few founders found
 * it there, and a family nobody else can open is not used for long. Every
 * step, and the whole of it, can be skipped; the settings keep the same
 * controls for later.
 *
 * The login page comes first because its editor is a page of its own, which
 * comes back here with ?step=password: the shared password lives only in this
 * page's state, never in storage, so a step after it must not be left.
 */
export default function WelcomePage() {
  const { t } = useTranslation('home')
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { familyId } = useAuth()
  const [step, setStep] = useState(() => {
    const asked = searchParams.get('step')
    // Only the steps before the password can be returned to by address.
    return asked === 'password' ? asked : 'design'
  })
  const [password, setPassword] = useState('')
  const [family, setFamily] = useState(null)

  useEffect(() => {
    if (!familyId) return
    let active = true
    // With the address the family holds, which is not always the one its
    // document asks for: a claim can lose to another family signing up at once.
    getFamily(familyId)
      .then(async (data) => (data ? { ...data, address: await getFamilyAddress(familyId, data.familySlug) } : data))
      .then((data) => { if (active) setFamily(data) })
      .catch(() => {})
    return () => { active = false }
  }, [familyId])

  // A birth sky made before signing up is taken over next (SignupPage used to
  // go there directly); the home page also reminds of it.
  const finish = () => navigate(loadSkyDraft() ? '/birth-sky/continue' : '/home', { replace: true })
  // HomePage opens the form for a memory when it finds this state.
  const postFirstPhoto = () => navigate('/home', { replace: true, state: { postMemory: true } })

  return (
    <AuthPageLayout title={t('welcome.title')} subtitle={t('welcome.subtitle')}>
      <div className="flex items-center justify-between mb-4">
        <p className="text-xs font-semibold tracking-widest text-bark-muted uppercase">
          {t('welcome.stepOf', { step: STEPS.indexOf(step) + 1, total: STEPS.length })}
        </p>
        <button type="button" onClick={finish} className="text-sm text-bark-muted hover:text-bark underline underline-offset-2">
          {t('welcome.skipAll')}
        </button>
      </div>
      {step === 'design' && (
        <DesignStep family={family} familyId={familyId} onDone={() => setStep('password')} />
      )}
      {step === 'password' && (
        <PasswordStep
          familyId={familyId}
          onDone={(value) => { setPassword(value); setStep('invite') }}
          onSkip={() => setStep('invite')}
        />
      )}
      {step === 'invite' && (
        <InviteStep family={family} familyId={familyId} password={password} onDone={() => setStep('photo')} />
      )}
      {step === 'photo' && <PhotoStep onPost={postFirstPhoto} onSkip={finish} />}
    </AuthPageLayout>
  )
}

function StepHeading({ icon, title, body }) {
  return (
    <div className="text-center mb-5">
      <div className="mx-auto mb-3 w-12 h-12 rounded-full bg-cream-dark flex items-center justify-center">
        {icon}
      </div>
      <h2 className="text-xl font-semibold text-bark">{title}</h2>
      <p className="text-sm text-bark-light mt-2">{body}</p>
    </div>
  )
}

function DesignStep({ family, familyId, onDone }) {
  const { t } = useTranslation('home')
  const navigate = useNavigate()
  const [error, setError] = useState('')

  // As in the settings: the login photo is shown before anyone signs in, so it
  // is the one picture stored unencrypted, and the upload says so.
  const handleUpload = async (url, publicId) => {
    setError('')
    try {
      await updateFamily(familyId, { loginHeaderImage: url, loginHeaderImagePublicId: publicId })
    } catch {
      setError(t('welcome.design.failed'))
    }
  }

  return (
    <div className="space-y-4">
      <StepHeading
        icon={<Palette className="w-6 h-6 text-kaydo" />}
        title={t('welcome.design.title')}
        body={t('welcome.design.body')}
      />
      <div className="bg-warm-white rounded-2xl p-4 shadow-sm space-y-3">
        <p className="text-sm font-medium text-bark">{t('welcome.design.photoLabel')}</p>
        <p className="text-xs text-bark-muted">{t('welcome.design.photoHint')}</p>
        {/* Keyed so the widget picks up the stored photo once the family has
            loaded; it reads currentUrl only when it mounts. */}
        <UploadWidget
          key={family ? 'loaded' : 'loading'}
          onUpload={handleUpload}
          currentUrl={family?.loginHeaderImage || ''}
          unencrypted
        />
      </div>
      <div className="bg-warm-white rounded-2xl p-4 shadow-sm space-y-3">
        <p className="text-sm font-medium text-bark">{t('welcome.design.editorLabel')}</p>
        <p className="text-xs text-bark-muted">{t('welcome.design.editorHint')}</p>
        <button
          type="button"
          onClick={() => navigate('/settings/login-designer?from=welcome')}
          className="w-full flex items-center justify-center gap-2 rounded-xl py-2.5 font-semibold text-kaydo bg-cream-dark hover:bg-cream-dark/70"
        >
          <Palette className="w-4 h-4" aria-hidden="true" />
          {t('welcome.design.openEditor')}
        </button>
      </div>
      {error && <p role="alert" className="text-red-600 text-sm bg-red-50 px-4 py-2 rounded-lg">{error}</p>}
      <button type="button" onClick={onDone} className="btn-kaydo w-full text-lg">
        {t('welcome.next')}
      </button>
    </div>
  )
}

function PasswordStep({ familyId, onDone, onSkip }) {
  const { t } = useTranslation('home')
  const { isDemo } = useAuth()
  const inputId = useId()
  const errorId = useId()
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (saving) return
    setError('')
    if (value.length < MIN_SHARED_PASSWORD_LENGTH) {
      setError(t('welcome.password.tooShort', { min: MIN_SHARED_PASSWORD_LENGTH }))
      return
    }
    // The demo has no viewers to let in and no function to hash the password.
    if (isDemo) {
      setError(t('demo:unavailable'))
      return
    }
    setSaving(true)
    try {
      await setSharedPassword(familyId, value)
      onDone(value)
    } catch (err) {
      devError('setSharedPassword failed:', err?.code, err?.message)
      setError(t('welcome.password.failed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <StepHeading
        icon={<KeyRound className="w-6 h-6 text-kaydo" />}
        title={t('welcome.password.title')}
        body={t('welcome.password.body')}
      />
      <div>
        <label htmlFor={inputId} className="block text-sm font-medium text-bark mb-1.5">
          {t('welcome.password.label')}
        </label>
        {/* Shown as typed: it is not the founder's own password but one to
            pass on, and a typo here would lock the whole family out. */}
        <input
          id={inputId}
          type="text"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={t('welcome.password.placeholder', { min: MIN_SHARED_PASSWORD_LENGTH })}
          {...(error ? { 'aria-invalid': true, 'aria-describedby': errorId } : {})}
          className="w-full px-4 py-3 bg-cream-dark rounded-xl border-none outline-none text-bark placeholder-bark-muted focus:ring-2 focus:ring-kaydo/30"
        />
        <p className="text-xs text-bark-muted mt-1.5">{t('welcome.password.hint')}</p>
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-red-600 text-sm bg-red-50 px-4 py-2 rounded-lg">{error}</p>
      )}
      <button
        type="submit"
        disabled={saving}
        className="btn-kaydo w-full flex items-center justify-center gap-2 text-lg disabled:opacity-60"
      >
        {saving
          ? <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
          : t('welcome.password.submit')}
      </button>
      <SkipButton onClick={onSkip} label={t('welcome.later')} />
    </form>
  )
}

function InviteStep({ family, familyId, password, onDone }) {
  const { t } = useTranslation('home')
  const [copied, setCopied] = useState('')

  // The address the settings show too.
  const link = family?.address
    ? `${window.location.origin}/family/${family.address}`
    : `${window.location.origin}/?family=${familyId}`
  const familyName = family?.familyName || ''

  // The link goes to WhatsApp through wa.me, as text in the address. The
  // password does not: that address passes WhatsApp's web servers outside the
  // chat's encryption, and link and password are meant to travel apart anyway,
  // so that a forwarded message alone opens nothing.
  const linkMessage = t(password ? 'welcome.invite.linkMessage' : 'welcome.invite.linkMessageNoPassword', { familyName, link })
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(linkMessage)}`

  const copy = async (what, text) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(what)
      setTimeout(() => setCopied(''), 2000)
    } catch {
      // Without clipboard access the field stays there to select by hand.
    }
  }

  const sharePassword = async () => {
    try {
      await navigator.share({ text: t('welcome.invite.passwordMessage', { familyName, password }) })
    } catch {
      // Closing the share sheet rejects too; nothing to report.
    }
  }

  return (
    <div className="space-y-4">
      <StepHeading
        icon={<Send className="w-6 h-6 text-kaydo" />}
        title={t('welcome.invite.title')}
        body={t(password ? 'welcome.invite.body' : 'welcome.invite.bodyNoPassword')}
      />

      <div className="bg-warm-white rounded-2xl p-4 shadow-sm space-y-3">
        <p className="text-sm font-medium text-bark">{t('welcome.invite.linkLabel')}</p>
        <p dir="ltr" className="text-sm text-kaydo font-medium break-all select-all">{link}</p>
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full flex items-center justify-center gap-2 rounded-xl py-3 font-semibold text-white bg-[#1f8f4e] hover:bg-[#187a42]"
        >
          <Share2 className="w-5 h-5" aria-hidden="true" />
          {t('welcome.invite.whatsapp')}
        </a>
        <CopyButton onClick={() => copy('link', link)} done={copied === 'link'} label={t('welcome.invite.copyLink')} doneLabel={t('welcome.invite.copied')} />
      </div>

      {password && (
        <div className="bg-warm-white rounded-2xl p-4 shadow-sm space-y-3">
          <p className="text-sm font-medium text-bark">{t('welcome.invite.passwordLabel')}</p>
          <p dir="ltr" className="font-mono text-bark text-base break-all select-all">{password}</p>
          <p className="text-xs text-bark-muted">{t('welcome.invite.passwordHint')}</p>
          {typeof navigator !== 'undefined' && navigator.share && (
            <button
              type="button"
              onClick={sharePassword}
              className="w-full flex items-center justify-center gap-2 rounded-xl py-2.5 font-semibold text-kaydo bg-cream-dark hover:bg-cream-dark/70"
            >
              <Share2 className="w-4 h-4" aria-hidden="true" />
              {t('welcome.invite.sharePassword')}
            </button>
          )}
          <CopyButton onClick={() => copy('password', password)} done={copied === 'password'} label={t('welcome.invite.copyPassword')} doneLabel={t('welcome.invite.copied')} />
        </div>
      )}

      <button type="button" onClick={onDone} className="btn-kaydo w-full text-lg">
        {t('welcome.next')}
      </button>
    </div>
  )
}

function PhotoStep({ onPost, onSkip }) {
  const { t } = useTranslation('home')
  return (
    <div className="space-y-4">
      <StepHeading
        icon={<ImagePlus className="w-6 h-6 text-kaydo" />}
        title={t('welcome.photo.title')}
        body={t('welcome.photo.body')}
      />
      <button type="button" onClick={onPost} className="btn-kaydo w-full flex items-center justify-center gap-2 text-lg">
        <ImagePlus className="w-5 h-5" aria-hidden="true" />
        {t('welcome.photo.submit')}
      </button>
      <SkipButton onClick={onSkip} label={t('welcome.later')} />
    </div>
  )
}

function CopyButton({ onClick, done, label, doneLabel }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-medium text-bark-light hover:text-bark"
    >
      {done ? <Check className="w-4 h-4" aria-hidden="true" /> : <Copy className="w-4 h-4" aria-hidden="true" />}
      {done ? doneLabel : label}
    </button>
  )
}

function SkipButton({ onClick, label }) {
  return (
    <button type="button" onClick={onClick} className="w-full py-2 text-sm text-bark-muted hover:text-bark">
      {label}
    </button>
  )
}
