import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { MoreHorizontal, Pencil, Trash2, ChevronLeft, ChevronRight, Mic, Video } from 'lucide-react'
import { useState, useRef, useEffect } from 'react'
import { formatDate } from '../../utils/helpers'
import { useAuth } from '../../context/AuthContext'
import EncryptedPhotoFrame from '../media/EncryptedPhotoFrame'
import { thumbAt, tinyPreviewAt } from '../../utils/mediaThumbs'
import { rememberFeedMemory } from '../../utils/feedPosition'
import CardFullscreenButton from './CardFullscreenButton'
import { cardLinkProps, CARD_FOCUS_RING } from '../../utils/cardLink'

export default function MemoryCardModern({ memory, onEdit, onDelete }) {
  const { t } = useTranslation('home')
  const [showMenu, setShowMenu] = useState(false)
  const [imgIndex, setImgIndex] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [isClamped, setIsClamped] = useState(false)
  const { isAdmin } = useAuth()
  const navigate = useNavigate()
  const touchStartX = useRef(null)
  const contentRef = useRef(null)

  // Only offer a "show more" toggle when the description actually overflows the
  // 3-line clamp — measured against the collapsed height so it stays accurate
  // across screen sizes and content lengths.
  useEffect(() => {
    if (expanded) return
    const el = contentRef.current
    if (el) setIsClamped(el.scrollHeight > el.clientHeight + 1)
  }, [memory.content, expanded])

  const allImages = memory.images?.length ? memory.images : (memory.imageUrl ? [memory.imageUrl] : [])

  const prevImg = (e) => {
    e?.stopPropagation()
    setImgIndex((i) => (i - 1 + allImages.length) % allImages.length)
  }
  const nextImg = (e) => {
    e?.stopPropagation()
    setImgIndex((i) => (i + 1) % allImages.length)
  }

  const onTouchStart = (e) => {
    touchStartX.current = e.touches[0].clientX
  }
  const onTouchEnd = (e) => {
    if (touchStartX.current === null) return
    const delta = touchStartX.current - e.changedTouches[0].clientX
    if (Math.abs(delta) > 40) {
      e.stopPropagation()
      delta > 0 ? nextImg() : prevImg()
    }
    touchStartX.current = null
  }

  return (
    <div
      className={`bg-warm-white rounded-2xl shadow-sm hover:shadow-md transition-shadow cursor-pointer ${CARD_FOCUS_RING}`}
      data-memory-id={memory.id}
      {...cardLinkProps(() => {
        rememberFeedMemory(memory.id)
        navigate(`/memory/${memory.id}`)
      }, memory.title)}
    >
      {/* Image slider */}
      {allImages.length > 0 ? (
        <div
          className="relative aspect-square bg-cream-dark overflow-hidden rounded-t-2xl"
          onTouchStart={allImages.length > 1 ? onTouchStart : undefined}
          onTouchEnd={allImages.length > 1 ? onTouchEnd : undefined}
        >
          {/* Blurred backdrop fills letterbox space around the photo */}
          <EncryptedPhotoFrame
                src={allImages[imgIndex]}
                thumbSrc={thumbAt(memory, imgIndex)}
                tinyPreview={tinyPreviewAt(memory, imgIndex)}
                alt={memory.title}
              />
          <div className="absolute bottom-2 left-2 z-10 flex gap-1.5">
            {memory.voiceMemos?.length > 0 && (
              <span className="flex items-center gap-1 bg-black/50 text-white text-xs px-2 py-0.5 rounded-full">
                <Mic className="w-3 h-3" /> {memory.voiceMemos.length}
              </span>
            )}
            {memory.videos?.length > 0 && (
              <span className="flex items-center gap-1 bg-black/50 text-white text-xs px-2 py-0.5 rounded-full">
                <Video className="w-3 h-3" /> {memory.videos.length}
              </span>
            )}
          </div>
          <CardFullscreenButton
            memory={memory}
            images={allImages}
            index={imgIndex}
            setIndex={setImgIndex}
            className="bg-black/40 hover:bg-black/60 text-white"
          />

          {allImages.length > 1 && (
            <>
              <button
                aria-label={t('common:a11y.previousPhoto')}
                onClick={prevImg}
                className="absolute left-2 top-1/2 -translate-y-1/2 z-10 w-7 h-7 bg-black/40 hover:bg-black/60 rounded-full flex items-center justify-center text-white transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                aria-label={t('common:a11y.nextPhoto')}
                onClick={nextImg}
                className="absolute right-2 top-1/2 -translate-y-1/2 z-10 w-7 h-7 bg-black/40 hover:bg-black/60 rounded-full flex items-center justify-center text-white transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              <span className="absolute top-2 right-2 z-10 bg-black/50 text-white text-xs font-medium px-2 py-0.5 rounded-full">
                {imgIndex + 1} / {allImages.length}
              </span>

              <div className="absolute bottom-2 left-1/2 -translate-x-1/2 z-10 flex gap-1">
                {/* For a pointer only: the arrows do the same with a name and a target big enough to tap, so the dots stay out of the tab order and the screen reader. */}
                {allImages.map((_, i) => (
                  <button
                    tabIndex={-1} aria-hidden="true"
                    key={i}
                    onClick={(e) => { e.stopPropagation(); setImgIndex(i) }}
                    className={`w-1.5 h-1.5 rounded-full transition-colors ${i === imgIndex ? 'bg-white' : 'bg-white/50'}`}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-t-2xl">
          <MemoryPlaceholderImage title={memory.title} />
          <div className="absolute bottom-2 left-2 flex gap-1.5">
            {memory.voiceMemos?.length > 0 && (
              <span className="flex items-center gap-1 bg-black/50 text-white text-xs px-2 py-0.5 rounded-full">
                <Mic className="w-3 h-3" /> {memory.voiceMemos.length}
              </span>
            )}
            {memory.videos?.length > 0 && (
              <span className="flex items-center gap-1 bg-black/50 text-white text-xs px-2 py-0.5 rounded-full">
                <Video className="w-3 h-3" /> {memory.videos.length}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Header */}
      <div className="flex items-center justify-between px-4 pt-4 pb-2">
        <span className="text-sm text-kaydo font-medium">
          {formatDate(memory.date)}
        </span>
        {isAdmin && (
          <div className="relative">
            <button
              aria-label={t('common:a11y.moreOptions')} aria-haspopup="menu" aria-expanded={showMenu}
              onClick={(e) => {
                e.stopPropagation()
                setShowMenu(!showMenu)
              }}
              className="text-bark-muted hover:text-bark p-1"
            >
              <MoreHorizontal className="w-5 h-5" />
            </button>
            {showMenu && (
              <div className="absolute right-0 top-8 bg-white rounded-xl shadow-lg py-2 z-50 min-w-[140px]">
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    setShowMenu(false)
                    onEdit?.(memory)
                  }}
                  className="w-full flex items-center gap-2 px-4 py-2 text-sm text-bark hover:bg-cream-dark"
                >
                  <Pencil className="w-4 h-4" /> {t('card.edit')}
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    setShowMenu(false)
                    onDelete?.(memory.id)
                  }}
                  className="w-full flex items-center gap-2 px-4 py-2 text-sm text-red-600 hover:bg-red-50"
                >
                  <Trash2 className="w-4 h-4" /> {t('card.delete')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Content */}
      {memory.content && (
        <div className="px-4 pb-3">
          <p
            ref={contentRef}
            className={`text-sm text-bark-light italic ${expanded ? '' : 'line-clamp-3'}`}
          >
            &ldquo;{memory.content}&rdquo;
          </p>
          {(isClamped || expanded) && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setExpanded((v) => !v)
              }}
              className="mt-1 text-xs font-medium text-kaydo hover:underline"
            >
              {expanded ? t('card.showLess') : t('card.showMore')}
            </button>
          )}
        </div>
      )}

      {/* Caption */}
      {memory.quote && (
        <p className="px-4 py-3 text-xs text-bark-muted italic text-center">
          {memory.quote}
        </p>
      )}
    </div>
  )
}

function MemoryPlaceholderImage({ title }) {
  const hue = title ? title.charCodeAt(0) * 5 % 360 : 30
  return (
    <div
      className="w-full aspect-square flex items-center justify-center"
      style={{ background: `hsl(${hue}, 30%, 85%)` }}
    >
      <svg viewBox="0 0 100 100" className="w-16 h-16 opacity-40">
        <rect x="10" y="20" width="80" height="60" rx="4" fill="currentColor" />
        <circle cx="35" cy="42" r="8" fill="white" opacity="0.5" />
        <path d="M10,70 L35,50 L55,65 L70,45 L90,70 L90,80 L10,80Z" fill="white" opacity="0.3" />
      </svg>
    </div>
  )
}
