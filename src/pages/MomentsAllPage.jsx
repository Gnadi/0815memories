import { memo, useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, Camera } from 'lucide-react'
import { useAllMoments } from '../hooks/useMemories'
import { useAuth } from '../context/AuthContext'
import MomentViewer from '../components/home/MomentViewer'
import PostEntryModal from '../components/admin/PostEntryModal'
import { formatRelativeDate } from '../utils/helpers'
import EncryptedImage from '../components/media/EncryptedImage'
import { thumbAt, tinyPreviewAt } from '../utils/mediaThumbs'
import { focusStyleAt } from '../utils/mediaFocus'
import { useBestOfs } from '../hooks/useBestOf'
import BestOfRow from '../components/bestof/BestOfRow'
import LoadError from '../components/LoadError'

const MomentCard = memo(function MomentCard({ moment, onOpen }) {
  return (
    <button
      onClick={onOpen}
      className="relative rounded-2xl overflow-hidden aspect-[9/16] bg-cream-dark group"
    >
      {moment.images?.[0] ? (
        <EncryptedImage
          src={moment.images[0]}
          thumbSrc={thumbAt(moment, 0)}
          tinyPreview={tinyPreviewAt(moment, 0)}
          alt={moment.caption}
          style={focusStyleAt(moment, 0)}
          className="absolute inset-0 w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center">
          <Camera className="w-8 h-8 text-bark-muted opacity-40" />
        </div>
      )}

      <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent pointer-events-none" />

      <div className="absolute bottom-0 left-0 right-0 px-3 py-2.5 pointer-events-none">
        {moment.caption && (
          <p className="text-white text-xs leading-snug line-clamp-2 mb-0.5 font-medium drop-shadow">
            {moment.caption}
          </p>
        )}
        <p className="text-white/70 text-[10px] font-medium drop-shadow">
          {moment.label || formatRelativeDate(moment.date)}
        </p>
      </div>
    </button>
  )
})

export default function MomentsAllPage() {
  const navigate = useNavigate()
  const { t } = useTranslation('home')
  const { familyId, isAdmin, encryptionKey } = useAuth()
  const { moments, loading, error, hasMore, loadMore, updateMoment, deleteMoment } = useAllMoments(familyId, encryptionKey)
  const { bestOfs } = useBestOfs(familyId, encryptionKey)
  const [viewingMomentIndex, setViewingMomentIndex] = useState(null)
  const [editingMoment, setEditingMoment] = useState(null)
  const [showEditModal, setShowEditModal] = useState(false)

  const handleEditMoment = useCallback((moment) => {
    setEditingMoment(moment)
    setShowEditModal(true)
  }, [])

  const handleDeleteMoment = useCallback(async (id) => {
    await deleteMoment(id)
  }, [deleteMoment])

  const handleCloseEditModal = useCallback(() => {
    setShowEditModal(false)
    setEditingMoment(null)
  }, [])

  const handleCloseViewer = useCallback(() => setViewingMomentIndex(null), [])

  // A moment turned into a memory has left this grid; show it where it went.
  const handleConverted = useCallback((type, id) => {
    if (type === 'memory') navigate(`/memory/${id}`)
  }, [navigate])

  if (loading) {
    return (
      <div className="min-h-screen bg-cream flex items-center justify-center">
        <div className="w-10 h-10 border-4 border-kaydo border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-cream pb-20 lg:pb-0">
      {/* Header */}
      <div className="sticky top-0 z-10 bg-cream border-b border-cream-dark px-4 py-3 flex items-center gap-3">
        <button
          onClick={() => navigate('/home')}
          className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-cream-dark transition-colors"
          aria-label={t('momentsPage.back')}
        >
          <ChevronLeft className="w-5 h-5 text-bark" />
        </button>
        <h1 className="text-lg font-bold text-bark">{t('momentsPage.title')}</h1>
      </div>

      <BestOfRow bestOfs={bestOfs} onOpen={(month) => navigate(`/best-of/${month}`)} />

      {/* Grid */}
      {moments.length === 0 && error ? (
        <LoadError error={error} className="m-3" />
      ) : moments.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 gap-4 text-bark-muted">
          <Camera className="w-12 h-12 opacity-40" />
          <p className="text-sm font-medium">{t('momentsPage.empty')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 p-3">
          {moments.map((moment, index) => (
            <MomentCardContainer
              key={moment.id}
              moment={moment}
              index={index}
              onOpen={setViewingMomentIndex}
            />
          ))}
        </div>
      )}
      {moments.length > 0 && hasMore && (
        <div className="flex justify-center pb-6">
          <button type="button" onClick={loadMore} className="px-5 py-2.5 rounded-full border border-cream-dark bg-warm-white text-sm font-semibold text-bark hover:border-kaydo transition-colors">
            {t('momentsPage.showMore')}
          </button>
        </div>
      )}

      {/* Moment Viewer */}
      {viewingMomentIndex !== null && moments.length > 0 && (
        <MomentViewer
          moments={moments}
          initialIndex={viewingMomentIndex}
          onClose={handleCloseViewer}
          isAdmin={isAdmin}
          onEdit={handleEditMoment}
          onDelete={handleDeleteMoment}
        />
      )}

      {/* Edit Moment Modal */}
      {showEditModal && (
        <PostEntryModal
          type="moment"
          entry={editingMoment}
          onClose={handleCloseEditModal}
          onSave={updateMoment}
          onConverted={handleConverted}
        />
      )}
    </div>
  )
}

// Wraps MomentCard so `onOpen` is memoized per-index, allowing React.memo to
// skip re-renders of unchanged cards when the viewer opens or moments re-arrive.
const MomentCardContainer = memo(function MomentCardContainer({ moment, index, onOpen }) {
  const handleOpen = useCallback(() => onOpen(index), [onOpen, index])
  return <MomentCard moment={moment} onOpen={handleOpen} />
})
