import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Maximize2 } from 'lucide-react'
import PhotoLightbox from '../memory/PhotoLightbox'
import { thumbsFor } from '../../utils/mediaThumbs'

/**
 * The small button in the bottom-right corner of a feed card's photo, which
 * opens the photos in the lightbox without leaving the feed. It shares the
 * card's index, so the lightbox opens on the photo the card shows and the card
 * is left on the one last looked at.
 */
export default function CardFullscreenButton({ memory, images, index, setIndex, className }) {
  const { t } = useTranslation('home')
  const [open, setOpen] = useState(false)
  const thumbs = useMemo(() => thumbsFor({ images, thumbs: memory.thumbs }), [images, memory.thumbs])
  const close = useCallback(() => setOpen(false), [])

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          // The card itself is a link to the memory.
          e.stopPropagation()
          setOpen(true)
        }}
        className={`absolute bottom-2 right-2 z-10 w-7 h-7 rounded-full flex items-center justify-center transition-colors ${className}`}
        aria-label={t('card.viewFullscreen')}
        title={t('card.viewFullscreen')}
      >
        <Maximize2 className="w-3.5 h-3.5" />
      </button>
      {open && (
        <PhotoLightbox
          images={images}
          thumbs={thumbs}
          thumbsTiny={memory.thumbsTiny}
          index={index}
          setIndex={setIndex}
          onClose={close}
        />
      )}
    </>
  )
}
