import { useTranslation } from 'react-i18next'
import { KeyRound } from 'lucide-react'
import HomeNoticeCard from './HomeNoticeCard'

/**
 * Tells an admin that the family has no shared password yet, so nobody can be
 * invited (see useSharedPasswordHint for when). It leads to the welcome steps
 * at the password, which go on to sending the link.
 */
export default function SharedPasswordHint({ snooze }) {
  const { t } = useTranslation('home')
  return (
    <HomeNoticeCard
      to="/welcome?step=password"
      background="kaydo"
      eyebrow={t('sharedPasswordHint.eyebrow')}
      title={t('sharedPasswordHint.title')}
      body={t('sharedPasswordHint.body')}
      cta={t('sharedPasswordHint.action')}
      icon={<KeyRound className="w-6 h-6 text-kaydo" />}
      onDismiss={snooze}
      dismissLabel={t('sharedPasswordHint.notNow')}
    />
  )
}
