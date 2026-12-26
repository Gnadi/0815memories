import { BookOpen, Trash2, Edit2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import EncryptedImage from '../media/EncryptedImage'
import { cardLinkProps, CARD_FOCUS_RING } from '../../utils/cardLink'

export default function ScrapbookCard({ scrapbook, onDelete }) {
  const { t } = useTranslation('scrapbook')
  const navigate = useNavigate()
  // The overview leaves `pages` encrypted, so its `.length` is a ciphertext
  // length, not a page count — read the stored count instead and fall back to
  // the array only when a caller did decrypt the book. Books last saved before
  // the count was stored have neither, and show no count rather than a wrong one.
  const pageCount = typeof scrapbook.pageCount === 'number'
    ? scrapbook.pageCount
    : Array.isArray(scrapbook.pages)
      ? scrapbook.pages.length
      : null
  const coverUrl = scrapbook.coverImageUrl || null

  const handleDelete = (e) => {
    e.stopPropagation()
    if (confirm(t('card.deleteConfirm', { title: scrapbook.title }))) {
      onDelete(scrapbook.id)
    }
  }

  return (
    <div
      {...cardLinkProps(() => navigate(`/scrapbook/${scrapbook.id}`), scrapbook.title)}
      className={`group relative bg-warm-white rounded-2xl overflow-hidden shadow-sm hover:shadow-md transition-all cursor-pointer border border-cream-dark ${CARD_FOCUS_RING}`}
    >
      {/* Cover image or placeholder */}
      <div className="aspect-[4/3] relative overflow-hidden bg-cream">
        {coverUrl ? (
          <EncryptedImage
            src={coverUrl}
            alt={scrapbook.title}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <BookOpen className="w-12 h-12 text-bark-muted opacity-40" />
          </div>
        )}
        {/* Overlay on hover */}
        <div className="absolute inset-0 bg-bark/0 group-hover:bg-bark/10 transition-colors" />
        {/* Edit badge */}
        <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity">
          <div className="bg-white/90 rounded-lg p-1.5 shadow">
            <Edit2 className="w-4 h-4 text-bark" />
          </div>
        </div>
      </div>

      {/* Info */}
      <div className="p-3 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold text-bark text-sm truncate">{scrapbook.title}</h3>
          {pageCount !== null && (
            <p className="text-xs text-bark-muted mt-0.5">
              {t('card.page', { count: pageCount })}
            </p>
          )}
        </div>
        <button
          aria-label={t('common:a11y.delete')}
          onClick={handleDelete}
          className="flex-shrink-0 p-1.5 text-bark-muted hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  )
}
