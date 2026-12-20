import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { Plus, BookOpen, Loader2, Sparkles } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useScrapbooks } from '../hooks/useScrapbooks'
import ScrapbookCard from '../components/scrapbook/ScrapbookCard'
import AutoScrapbookModal from '../components/scrapbook/AutoScrapbookModal'
import Sidebar from '../components/layout/Sidebar'
import MobileHeader from '../components/layout/MobileHeader'
import { LAYOUT_PRESETS } from '../components/scrapbook/layoutPresets'
import { devError } from '../utils/devLog'
import { COVER_SCHEMES } from '../utils/autoScrapbook'
import LoadError from '../components/LoadError'

function makeCoverPage() {
  const currentYear = new Date().getFullYear().toString()
  const scheme = COVER_SCHEMES[Math.floor(Math.random() * COVER_SCHEMES.length)]

  const preset = LAYOUT_PRESETS.find((p) => p.id === 'cover-magazine')
  const elements = preset.elements.map((el) => {
    if (el.type !== 'text') return { ...el, id: crypto.randomUUID() }
    const isYear = el.text === '2025'
    return {
      ...el,
      id: crypto.randomUUID(),
      color: isYear ? scheme.accentColor : scheme.titleColor,
      ...(isYear ? { text: currentYear } : {}),
    }
  })

  return {
    id: crypto.randomUUID(),
    backgroundColor: scheme.bg,
    backgroundPattern: 'none',
    elements,
    customizable: false,
  }
}

export default function ScrapbooksPage() {
  const { t } = useTranslation('scrapbook')
  const navigate = useNavigate()
  const { familyId, encryptionKey } = useAuth()
  const { scrapbooks, loading, error: loadError, addScrapbook, deleteScrapbook } = useScrapbooks(familyId, encryptionKey)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState(null)
  const [autoOpen, setAutoOpen] = useState(false)

  const handleCreate = async () => {
    if (!familyId) { setError(t('errors.notAuthenticated')); return }
    setCreating(true)
    setError(null)
    try {
      const id = await addScrapbook({
        title: t('common:createSheet.defaultScrapbookTitle'),
        coverImageUrl: null,
        pages: [makeCoverPage()],
      })
      navigate(`/scrapbook/${id}`)
    } catch (err) {
      devError('Failed to create scrapbook:', err)
      setError(t('errors.createFailed'))
    } finally {
      setCreating(false)
    }
  }

  // The modal builds the pages; saving and opening the book happen here, so a
  // generated book lands in the editor exactly like a hand-made one.
  const handleAutoCreate = async ({ title, pages, coverImageUrl }) => {
    if (!familyId) throw new Error('not authenticated')
    const id = await addScrapbook({ title, coverImageUrl, pages })
    navigate(`/scrapbook/${id}`)
  }

  const autoButton = (
    <button
      onClick={() => setAutoOpen(true)}
      className="flex items-center gap-2 text-sm font-medium px-4 py-2 rounded-xl border-2 border-kaydo text-kaydo hover:bg-kaydo/5 transition-colors"
    >
      <Sparkles className="w-4 h-4" />
      {t('auto.open')}
    </button>
  )

  return (
    <div className="min-h-screen bg-cream flex">
      <Sidebar />
      <div className="flex-1 flex flex-col min-w-0">
        <MobileHeader />
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-6">
          {/* Error banner */}
          {error && (
            <div className="mb-4 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
              {error}
            </div>
          )}

          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
            <div className="min-w-0">
              <h1 className="text-2xl font-bold text-bark">{t('list.title')}</h1>
              <p className="text-sm text-bark-muted mt-0.5">{t('list.subtitle')}</p>
            </div>
            <div className="flex items-center gap-2 flex-wrap justify-end">
              {autoButton}
              <button
                onClick={handleCreate}
                disabled={creating}
                className="btn-kaydo flex items-center gap-2 text-sm"
              >
                {creating ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                {t('list.newScrapbook')}
              </button>
            </div>
          </div>

          {/* Content */}
          {loading ? (
            <div className="flex items-center justify-center py-20">
              <Loader2 className="w-8 h-8 animate-spin text-kaydo" />
            </div>
          ) : scrapbooks.length === 0 && loadError ? (
            <LoadError error={loadError} />
          ) : scrapbooks.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <div className="w-20 h-20 bg-cream-dark rounded-full flex items-center justify-center mb-4">
                <BookOpen className="w-10 h-10 text-bark-muted" />
              </div>
              <h2 className="text-lg font-semibold text-bark mb-2">{t('empty.heading')}</h2>
              <p className="text-sm text-bark-muted mb-6 max-w-xs">
                {t('empty.body')}
              </p>
              <div className="flex items-center gap-2 flex-wrap justify-center">
                <button onClick={handleCreate} disabled={creating} className="btn-kaydo flex items-center gap-2">
                  {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                  {t('list.createScrapbook')}
                </button>
                {autoButton}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
              {scrapbooks.map((s) => (
                <ScrapbookCard key={s.id} scrapbook={s} onDelete={deleteScrapbook} />
              ))}
              {/* Quick create card */}
              <button
                onClick={handleCreate}
                disabled={creating}
                className="aspect-[4/3] rounded-2xl border-2 border-dashed border-cream-dark hover:border-kaydo hover:bg-kaydo/5 transition-colors flex flex-col items-center justify-center gap-2 text-bark-muted hover:text-kaydo"
              >
                {creating ? (
                  <Loader2 className="w-8 h-8 animate-spin" />
                ) : (
                  <Plus className="w-8 h-8" />
                )}
                <span className="text-xs font-medium">{t('list.newScrapbook')}</span>
              </button>
            </div>
          )}
        </main>
      </div>
      {autoOpen && (
        <AutoScrapbookModal
          familyId={familyId}
          encryptionKey={encryptionKey}
          onClose={() => setAutoOpen(false)}
          onCreate={handleAutoCreate}
        />
      )}
    </div>
  )
}
