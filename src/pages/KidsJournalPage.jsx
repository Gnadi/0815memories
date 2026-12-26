import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { PenLine, Plus, Baby } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useKids } from '../hooks/useKids'
import { useJournalSummaries } from '../hooks/useJournals'
import KidJournalCard from '../components/journal/KidJournalCard'
import AddKidModal from '../components/admin/AddKidModal'
import Sidebar from '../components/layout/Sidebar'
import MobileHeader from '../components/layout/MobileHeader'

export default function KidsJournalPage() {
  const { t } = useTranslation('journal')
  const { isAdmin, familyId, encryptionKey } = useAuth()
  const navigate = useNavigate()
  const { kids, loading, addKid, updateKid, deleteKid } = useKids(familyId, encryptionKey)
  const statsByKid = useJournalSummaries(familyId, kids.map((kid) => kid.id))
  const [showAddKid, setShowAddKid] = useState(false)
  const [editingKid, setEditingKid] = useState(null)
  const [deleteError, setDeleteError] = useState(null)

  // Deleting a child deletes the entries written for them too, so the
  // question says how many go with it.
  const handleDeleteKid = async (kid) => {
    const count = statsByKid[kid.id]?.count || 0
    const question = count > 0
      ? t('list.deleteChildConfirmWithEntries', { name: kid.name, count })
      : t('list.deleteChildConfirm', { name: kid.name })
    if (!confirm(question)) return
    setDeleteError(null)
    try {
      await deleteKid(kid.id)
    } catch {
      setDeleteError(t('list.deleteChildFailed', { name: kid.name }))
    }
  }

  useEffect(() => {
    if (!isAdmin) navigate('/home')
  }, [isAdmin, navigate])

  if (!isAdmin) return null

  return (
    <div className="min-h-screen bg-cream flex">
      <Sidebar />
      <div className="flex-1 flex flex-col min-w-0 min-h-screen pb-20 lg:pb-0">
        <MobileHeader />
        <div className="flex-1 p-4 md:p-8 max-w-4xl mx-auto w-full">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-bark mb-2">{t('list.title')}</h1>
        <p className="text-bark-muted max-w-lg">
          {t('list.subtitle')}
        </p>
        <button
          onClick={() => {
            setEditingKid(null)
            setShowAddKid(true)
          }}
          className="btn-kaydo mt-5 flex items-center gap-2"
        >
          <PenLine className="w-4 h-4" />
          {t('list.addChild')}
        </button>
      </div>

      {deleteError && (
        <p role="alert" className="mb-4 text-sm text-red-600">{deleteError}</p>
      )}

      {/* Kids grid */}
      {loading ? (
        <div className="flex items-center justify-center py-16">
          <div className="w-6 h-6 border-2 border-kaydo border-t-transparent rounded-full animate-spin" />
        </div>
      ) : kids.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 gap-4 text-center">
          <div className="w-16 h-16 rounded-full bg-cream-dark flex items-center justify-center">
            <Baby className="w-8 h-8 text-bark-muted" />
          </div>
          <div>
            <p className="font-semibold text-bark">{t('list.empty.heading')}</p>
            <p className="text-sm text-bark-muted mt-1">{t('list.empty.body')}</p>
          </div>
          <button
            onClick={() => setShowAddKid(true)}
            className="btn-kaydo flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            {t('list.empty.addFirstChild')}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {kids.map((kid) => (
            <KidJournalCard
              key={kid.id}
              kid={kid}
              journalCount={statsByKid[kid.id]?.count || 0}
              lastEntryDate={statsByKid[kid.id]?.last}
              onViewArchive={() => navigate(`/journal/${kid.id}`)}
              onViewSky={() => navigate(`/journal/${kid.id}/sky`)}
              onEdit={() => {
                setEditingKid(kid)
                setShowAddKid(true)
              }}
              onDelete={() => handleDeleteKid(kid)}
            />
          ))}

          {/* Add another child */}
          <button
            onClick={() => {
              setEditingKid(null)
              setShowAddKid(true)
            }}
            className="bg-warm-white border-2 border-dashed border-cream-darker rounded-2xl p-5 flex flex-col items-center justify-center gap-3 text-bark-muted hover:border-kaydo hover:text-kaydo transition-colors min-h-[180px]"
          >
            <Plus className="w-8 h-8" />
            <span className="text-sm font-medium">{t('list.addAnotherChild')}</span>
          </button>
        </div>
      )}

      {showAddKid && (
        <AddKidModal
          kid={editingKid}
          onClose={() => { setShowAddKid(false); setEditingKid(null) }}
          onSave={editingKid ? updateKid : addKid}
        />
      )}
        </div>
      </div>
    </div>
  )
}
