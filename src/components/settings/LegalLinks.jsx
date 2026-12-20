import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Scale } from 'lucide-react'

// The privacy policy, terms and contact, for everyone signed in. Viewers
// have no account and see no other page that links to them, and the policy
// is to be easy to reach for as long as the data is kept, not only at signup.
export default function LegalLinks() {
  const { t } = useTranslation('settings')
  return (
    <section aria-labelledby="settings-legal" className="bg-warm-white rounded-2xl p-4 lg:p-6 shadow-sm">
      <div className="flex items-center gap-2 mb-3">
        <Scale className="w-5 h-5 text-kaydo" aria-hidden="true" />
        <h2 id="settings-legal" className="text-lg font-bold text-bark">{t('legal.title')}</h2>
      </div>
      <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <li><Link to="/privacy-policy" className="text-kaydo font-semibold hover:underline">{t('legal.privacy')}</Link></li>
        <li><Link to="/terms" className="text-kaydo font-semibold hover:underline">{t('legal.terms')}</Link></li>
        <li><Link to="/contact" className="text-kaydo font-semibold hover:underline">{t('legal.contact')}</Link></li>
      </ul>
    </section>
  )
}
