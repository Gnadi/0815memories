import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Lock, Plus } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { mayCheckIn, useBlackBox } from '../hooks/useBlackBox'
import { useKids } from '../hooks/useKids'
import BlackBoxCard from '../components/blackbox/BlackBoxCard'
import Sidebar from '../components/layout/Sidebar'
import MobileHeader from '../components/layout/MobileHeader'

export default function BlackBoxPage() {
  const { t } = useTranslation('blackbox')
  const { isAdmin, familyId, encryptionKey, user } = useAuth()
  const navigate = useNavigate()
  // A viewer — a grandparent, or the child the capsule was written for — sees
  // the capsules that have opened, and only reads them.
  const { boxes, loading, deleteBox, fetchContent, checkIn } =
    useBlackBox(familyId, encryptionKey, { openOnly: !isAdmin })
  // Children are the admins' to read; a viewer's card goes without the name.
  const { kids } = useKids(isAdmin ? familyId : null, encryptionKey)

  const kidMap = Object.fromEntries(kids.map((k) => [k.id, k]))

  return (
    <div className="min-h-screen bg-cream flex">
      <Sidebar />
      <div className="flex-1 flex flex-col min-w-0 min-h-screen pb-20 lg:pb-0">
        <MobileHeader />
        <div className="flex-1 p-4 md:p-8 max-w-3xl mx-auto w-full">
      {/* Header */}
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-10 h-10 rounded-2xl bg-bark flex items-center justify-center">
            <Lock className="w-5 h-5 text-white" />
          </div>
          <h1 className="text-3xl font-bold text-bark">{t('page.title')}</h1>
        </div>
        <p className="text-bark-muted max-w-lg">
          {t(isAdmin ? 'page.description' : 'page.viewerDescription')}
        </p>
        {isAdmin && (
        <button
          onClick={() => navigate('/blackbox/new')}
          className="mt-5 flex items-center gap-2 bg-bark text-white px-5 py-2.5 rounded-xl text-sm font-bold hover:bg-bark/90 transition-colors"
        >
          <Plus className="w-4 h-4" />
          {t('page.preserveMoment')}
        </button>
        )}
      </div>

      {/* Boxes */}
      {loading ? (
        <div className="flex items-center justify-center py-16">
          <div className="w-6 h-6 border-2 border-kaydo border-t-transparent rounded-full animate-spin" />
        </div>
      ) : boxes.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 gap-4 text-center">
          <div className="w-16 h-16 rounded-full bg-bark/10 flex items-center justify-center">
            <Lock className="w-8 h-8 text-bark-muted" />
          </div>
          <div>
            <p className="font-semibold text-bark">{t('empty.heading')}</p>
            <p className="text-sm text-bark-muted mt-1">
              {t(isAdmin ? 'empty.body' : 'empty.viewerBody')}
            </p>
          </div>
          {isAdmin && (
          <button
            onClick={() => navigate('/blackbox/new')}
            className="flex items-center gap-2 bg-bark text-white px-5 py-2.5 rounded-xl text-sm font-bold hover:bg-bark/90 transition-colors"
          >
            <Plus className="w-4 h-4" />
            {t('empty.cta')}
          </button>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {boxes.map((box) => (
            <BlackBoxCard
              key={box.id}
              box={box}
              kidName={box.childId ? kidMap[box.childId]?.name : null}
              onDelete={isAdmin ? () => {
                if (confirm(t('confirmDelete'))) {
                  deleteBox(box.id)
                }
              } : undefined}
              onFetchContent={fetchContent}
              onCheckIn={isAdmin && mayCheckIn(box, user?.uid) ? checkIn : undefined}
            />
          ))}
        </div>
      )}

        </div>
      </div>
    </div>
  )
}
