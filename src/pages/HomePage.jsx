import { lazy, Suspense, useState, useEffect } from 'react'
import { useNavigate, useLocation, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import Sidebar from '../components/layout/Sidebar'
import MobileHeader from '../components/layout/MobileHeader'
import DailyMoments from '../components/home/DailyMoments'
import MomentViewer from '../components/home/MomentViewer'
import FeaturedJourney from '../components/home/FeaturedJourney'
import MemoryFeed from '../components/home/MemoryFeed'
import AlbumGlimpse from '../components/home/AlbumGlimpse'
import OurYearHomeCard from '../components/ouryear/OurYearHomeCard'
import AdventHomeCard from '../components/advent/AdventHomeCard'
import VerifyEmailBanner from '../components/home/VerifyEmailBanner'
import LoginPhotoHint from '../components/home/LoginPhotoHint'
import SharedPasswordHint from '../components/home/SharedPasswordHint'
import SkyDraftHint from '../components/home/SkyDraftHint'
import FeedbackHint from '../components/home/FeedbackHint'
import FamilyDeletionBanner from '../components/home/FamilyDeletionBanner'
import { useMemories, useMoments } from '../hooks/useMemories'
import { hasSeenBestOf, useCurrentBestOf } from '../hooks/useBestOf'
import { useAuth } from '../context/AuthContext'
import { useSharedPasswordHint } from '../hooks/useSharedPasswordHint'
import { takeFeedMemory } from '../utils/feedPosition'

// The forms for writing a memory or a moment are admin-only and open on a
// tap, yet a static import put them, drag and drop and the voice recorder
// included (about 32 KB gz), in front of every member's home page.
const loadPostEntryModal = () => import('../components/admin/PostEntryModal')
const PostEntryModal = lazy(loadPostEntryModal)

export default function HomePage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { t } = useTranslation('home')
  // The last of the welcome steps (WelcomePage) leads here to post the first
  // photo. The state is cleared once read, so a reload does not open it again.
  const [showPostModal, setShowPostModal] = useState(() => !!location.state?.postMemory)
  useEffect(() => {
    if (location.state?.postMemory) navigate(location.pathname, { replace: true, state: null })
  }, [location.state, location.pathname, navigate])
  const [editingMemory, setEditingMemory] = useState(null)
  const [viewingMomentIndex, setViewingMomentIndex] = useState(null)
  const [showMomentModal, setShowMomentModal] = useState(false)
  const [editingMoment, setEditingMoment] = useState(null)
  const { isAdmin, isDemo, familyId, encryptionKey } = useAuth()
  // Not in the demo: there is no server to ask, and nobody to invite.
  const passwordHint = useSharedPasswordHint(familyId, isAdmin && !isDemo)
  const { memories, featuredMemory, loading, error: memoriesError, addMemory, updateMemory, deleteMemory } = useMemories(familyId, encryptionKey)
  const { moments, addMoment, updateMoment, deleteMoment } = useMoments(familyId, encryptionKey)
  const bestOf = useCurrentBestOf({ familyId, encryptionKey, isAdmin })

  const nonFeaturedMemories = memories.filter((m) => !m.featured)

  const handleEdit = (memory) => {
    setEditingMemory(memory)
    setShowPostModal(true)
  }

  const handleDelete = async (id) => {
    if (window.confirm(t('deleteMemoryConfirm'))) {
      await deleteMemory(id)
    }
  }

  const handleCloseModal = () => {
    setShowPostModal(false)
    setEditingMemory(null)
  }

  const handleEditMoment = (moment) => {
    setEditingMoment(moment)
    setShowMomentModal(true)
  }

  const handleDeleteMoment = async (id) => {
    await deleteMoment(id)
  }

  const handleCloseMomentModal = () => {
    setShowMomentModal(false)
    setEditingMoment(null)
  }

  // An admin is likely to write something, so their device fetches the form
  // once the feed has had its turn, and the first tap does not wait for it.
  useEffect(() => {
    if (!isAdmin) return
    const timer = setTimeout(() => { loadPostEntryModal().catch(() => {}) }, 4000)
    return () => clearTimeout(timer)
  }, [isAdmin])

  // Coming back from a memory, jump to its card instead of the top. Taken once
  // the feed has rendered; a card that is gone (deleted, past the page size)
  // just leaves the page at the top.
  useEffect(() => {
    if (loading) return
    const id = takeFeedMemory()
    if (!id) return
    const card = document.querySelector(`[data-memory-id="${CSS.escape(id)}"]`)
    card?.scrollIntoView({ block: 'center' })
  }, [loading])

  if (loading) {
    return (
      <div className="min-h-screen bg-cream flex items-center justify-center">
        <div className="w-10 h-10 border-4 border-kaydo border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-cream flex">
      <Sidebar onPostMemory={() => setShowPostModal(true)} />

      <div className="flex-1 flex flex-col min-w-0 min-h-screen pb-20 lg:pb-0">
        <MobileHeader />

        {/* The page widens on large screens only so the memory feed can spread
            into two columns; the other sections keep their single-column width. */}
        <main className="flex-1 px-4 lg:px-8 py-6 max-w-3xl min-[88rem]:max-w-[92rem] mx-auto w-full">
          <div className="mx-auto w-full max-w-[44rem]">
            <FamilyDeletionBanner />
            <VerifyEmailBanner />
            <SkyDraftHint />
            {/* One suggestion at a time, and the password first: without it
                the family cannot see the login page the photo is for. */}
            {passwordHint.show
              ? <SharedPasswordHint snooze={passwordHint.snooze} />
              : <LoginPhotoHint />}
          </div>
          <DailyMoments
            moments={moments}
            bestOf={bestOf}
            bestOfSeen={!!bestOf && hasSeenBestOf(familyId, bestOf.month)}
            onOpenBestOf={() => navigate(`/best-of/${bestOf.month}`)}
            onAddMoment={() => setShowMomentModal(true)}
            onMomentClick={(index) => setViewingMomentIndex(index)}
            onViewAll={() => navigate('/moments')}
          />
          <div className="mx-auto w-full max-w-[44rem]">
            <AdventHomeCard />
            <FeaturedJourney memory={featuredMemory} memories={memories} />
          </div>
          <MemoryFeed
            memories={nonFeaturedMemories}
            error={memoriesError}
            onEdit={handleEdit}
            onDelete={handleDelete}
          />
          <div className="mx-auto w-full max-w-[44rem]">
            <AlbumGlimpse memories={memories} />

            {/* Smart Timeline CTA */}
            <Link
              to="/timeline"
              className="block mt-6 rounded-2xl overflow-hidden group"
              style={{ background: 'linear-gradient(135deg, #A04420 0%, #C25A2E 60%, #D4784A 100%)' }}
            >
              <div className="px-6 py-7 flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold tracking-widest text-white/70 uppercase mb-1">{t('timelineCta.eyebrow')}</p>
                  <h3 className="font-serif text-xl font-bold text-white leading-snug">
                    {t('timelineCta.title')}
                  </h3>
                  <p className="text-sm text-white/80 mt-1 leading-relaxed max-w-[220px]">
                    {t('timelineCta.body')}
                  </p>
                </div>
                <div className="flex-shrink-0 ml-4">
                  <div className="w-12 h-12 rounded-full bg-white/20 flex items-center justify-center group-hover:bg-white/30 transition-colors">
                    <svg className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                    </svg>
                  </div>
                </div>
              </div>
            </Link>

            {/* "Our Year" — renders only for the two partners of a ritual */}
            <OurYearHomeCard />

            {/* Below the feed: a question for when the family has looked around */}
            <div className="mt-6">
              <FeedbackHint />
            </div>
          </div>
        </main>
      </div>

      <Suspense fallback={null}>
        {/* Post Memory Modal */}
        {showPostModal && (
          <PostEntryModal
            type="memory"
            entry={editingMemory}
            onClose={handleCloseModal}
            onSave={editingMemory ? updateMemory : addMemory}
          />
        )}

        {/* Moment Viewer */}
        {viewingMomentIndex !== null && moments.length > 0 && (
          <MomentViewer
            moments={moments}
            initialIndex={viewingMomentIndex}
            onClose={() => setViewingMomentIndex(null)}
            isAdmin={isAdmin}
            onEdit={handleEditMoment}
            onDelete={handleDeleteMoment}
          />
        )}

        {/* Post Moment Modal (admin only) */}
        {showMomentModal && (
          <PostEntryModal
            type="moment"
            entry={editingMoment}
            onClose={handleCloseMomentModal}
            onSave={editingMoment ? updateMoment : addMoment}
          />
        )}
      </Suspense>
    </div>
  )
}
