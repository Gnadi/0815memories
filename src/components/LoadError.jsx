import { useTranslation } from 'react-i18next'
import { AlertTriangle } from 'lucide-react'
import { useAuth } from '../context/AuthContext'

/**
 * What a list shows when it could not be loaded, in place of its empty state.
 *
 * A failed subscription used to leave the list empty and the page showing what
 * a new family sees — "No memories yet" to an admin a co-admin had just
 * removed, or to anyone offline on a first start. A refusal by the rules means
 * the session no longer gives access, so that one leads back to signing in;
 * anything else can be tried again.
 */
export default function LoadError({ error, className = '' }) {
  const { t } = useTranslation('common')
  const { logout } = useAuth()
  const refused = error?.code === 'permission-denied'

  return (
    <div role="alert" className={`bg-warm-white rounded-2xl p-8 text-center ${className}`}>
      <AlertTriangle className="w-8 h-8 text-kaydo mx-auto mb-3" aria-hidden="true" />
      <p className="text-bark font-semibold">{t(refused ? 'loadError.refusedTitle' : 'loadError.title')}</p>
      <p className="text-bark-muted text-sm mt-1">{t(refused ? 'loadError.refusedBody' : 'loadError.body')}</p>
      <button
        type="button"
        onClick={refused ? () => logout() : () => window.location.reload()}
        className="mt-4 px-5 py-2.5 rounded-full bg-kaydo text-white text-sm font-semibold hover:bg-kaydo/90 transition-colors"
      >
        {t(refused ? 'loadError.signInAgain' : 'loadError.retry')}
      </button>
    </div>
  )
}
