import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import CrossfadeImage from '../media/CrossfadeImage'
import { tinyPreviewAt } from '../../utils/mediaThumbs'
import useSwipe from './useSwipe'
import useCloseOnBack from '../../hooks/useCloseOnBack'
import useDialogFocus from '../../hooks/useDialogFocus'

/**
 * The fullscreen view of a memory's photos, shared by the detail page's hero
 * and the cards of the home feed. `index` and `setIndex` belong to the caller,
 * so closing the lightbox leaves the hero or card on the photo last looked at.
 *
 * It is portalled to the body because a feed card is transformed (rotated, or
 * lifted on hover), and a transformed ancestor would pin a fixed element to the
 * card instead of the viewport. React still bubbles events through a portal to
 * the card, whose click opens the memory, so the lightbox stops its own clicks
 * and touches from leaving it.
 *
 * Opening it adds a history entry, so the back button or gesture closes it
 * and leaves the page beneath where it was. Without one, back from the feed
 * left the app, and in the installed PWA closed it.
 */
export default function PhotoLightbox({ images, thumbs = [], thumbsTiny, index, setIndex, onClose }) {
  const { t } = useTranslation('memory')
  const count = images.length
  const prev = () => setIndex((i) => (i - 1 + count) % count)
  const next = () => setIndex((i) => (i + 1) % count)
  const swipe = useSwipe(prev, next)
  const close = useCloseOnBack(onClose)
  const dialogRef = useRef(null)
  // On the stack of open dialogs without an onEscape of its own: this viewer
  // closes itself on Escape, and being on top keeps a dialog beneath it from
  // closing in the same keystroke.
  useDialogFocus(dialogRef, true)
  // setIndex should be stable (a state setter), or this re-runs, and with it
  // the body scroll lock, on every render.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') close()
      if (e.key === 'ArrowLeft') setIndex((i) => (i - 1 + count) % count)
      if (e.key === 'ArrowRight') setIndex((i) => (i + 1) % count)
    }
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = ''
      window.removeEventListener('keydown', onKey)
    }
  }, [count, close, setIndex])

  return createPortal(
    <div
      ref={dialogRef}
      className="fixed inset-0 z-50 bg-black flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      onClick={(e) => { e.stopPropagation(); close() }}
      onTouchStart={(e) => { e.stopPropagation(); swipe.onTouchStart(e) }}
      onTouchEnd={(e) => { e.stopPropagation(); swipe.onTouchEnd(e) }}
      onTouchCancel={(e) => { e.stopPropagation(); swipe.onTouchCancel(e) }}
    >
      {/* Close */}
      <button
        className="absolute top-4 right-4 w-10 h-10 bg-white/10 hover:bg-white/20 rounded-full flex items-center justify-center text-white transition-colors z-10"
        onClick={(e) => { e.stopPropagation(); close() }}
        aria-label={t('hero.closeFullscreen')}
      >
        <X className="w-5 h-5" />
      </button>

      {count > 1 && (
        <span className="absolute top-4 left-1/2 -translate-x-1/2 text-white/70 text-sm font-medium">
          {index + 1} / {count}
        </span>
      )}

      {/* The thumbnail the hero or card was just showing is already decrypted,
          so it is on screen at once, and the original fades in over it. On
          its own the original showed a placeholder square until it had
          loaded, a flash on every opening and every arrow. `cut`: photos
          of different shapes do not cover each other here, so a fade
          between two of them showed both. */}
      <CrossfadeImage
        src={images[index]}
        thumbSrc={thumbs[index] || ''}
        tinyPreview={tinyPreviewAt({ images, thumbsTiny }, index)}
        fit="object-contain"
        cut
        className="absolute inset-0"
      />
      {/* A tap on the photo itself keeps the lightbox open, as before; one
          on the black around it closes it. */}
      <div className="absolute inset-0" onClick={keepOpenOnPhoto} />

      {count > 1 && (
        <>
          <button
            aria-label={t('common:a11y.previousPhoto')}
            className="absolute left-4 top-1/2 -translate-y-1/2 w-10 h-10 bg-white/10 hover:bg-white/20 rounded-full flex items-center justify-center text-white transition-colors"
            onClick={(e) => { e.stopPropagation(); prev() }}
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
          <button
            aria-label={t('common:a11y.nextPhoto')}
            className="absolute right-4 top-1/2 -translate-y-1/2 w-10 h-10 bg-white/10 hover:bg-white/20 rounded-full flex items-center justify-center text-white transition-colors"
            onClick={(e) => { e.stopPropagation(); next() }}
          >
            <ChevronRight className="w-6 h-6" />
          </button>

          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex gap-2">
            {/* For a pointer only: the arrows do the same with a name and a target big enough to tap, so the dots stay out of the tab order and the screen reader. */}
            {images.map((_, i) => (
              <button
                tabIndex={-1} aria-hidden="true"
                key={i}
                onClick={(e) => { e.stopPropagation(); setIndex(i) }}
                className={`w-2 h-2 rounded-full transition-colors ${i === index ? 'bg-white' : 'bg-white/40'}`}
              />
            ))}
          </div>
        </>
      )}
    </div>,
    document.body,
  )
}

// Whether a tap landed on the photo shown with object-contain in the lightbox,
// rather than on the black bars around it: the topmost picture's own size,
// fitted into the frame, is where the photo is.
function keepOpenOnPhoto(e) {
  const frame = e.currentTarget.getBoundingClientRect()
  const pictures = e.currentTarget.parentElement?.querySelectorAll('img') ?? []
  const shown = [...pictures].reverse().find((img) => img.naturalWidth && img.style.opacity !== '0')
  if (!shown) return
  const scale = Math.min(frame.width / shown.naturalWidth, frame.height / shown.naturalHeight)
  const width = shown.naturalWidth * scale
  const height = shown.naturalHeight * scale
  const x = e.clientX - frame.left - (frame.width - width) / 2
  const y = e.clientY - frame.top - (frame.height - height) / 2
  if (x >= 0 && x <= width && y >= 0 && y <= height) e.stopPropagation()
}
