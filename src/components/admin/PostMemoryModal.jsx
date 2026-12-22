import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X, Plus, Image as ImageIcon, Mic, Video, Camera } from 'lucide-react'
import { Timestamp } from '../../config/firestore'
import { useAuth } from '../../context/AuthContext'
import { devError } from '../../utils/devLog'
import { useMediaUploader, videoPosterFields } from '../../hooks/useMediaUploader'
import { decryptMemoryRich } from '../../services/memories'
import VoiceMemoRecorder from './VoiceMemoRecorder'
import PolaroidBorderEditor from './PolaroidBorderEditor'
import RichTextEditorLazy, { EditorSkeleton } from './RichTextEditorLazy'
import { resolvePolaroidBorder } from '../home/polaroidBorder'
import { thumbsFor, buildThumbs, tinyPreviewsUpdate } from '../../utils/mediaThumbs'
import { dayFromStored, localToday, storedFromDay } from '../../utils/calendarDay'
import { memoryFormToMomentDraft } from '../../utils/entryConversion'
import EntryTypeSwitch from './EntryTypeSwitch'
import SortableMediaTiles from './SortableMediaTiles'
import SortableVideoList from './SortableVideoList'
import {
  EMPTY_RICH_DOC,
  isRichDoc,
  plainTextToRich,
  richToPlainText,
  stripPendingMedia,
} from '../../utils/richText'
import useDialogFocus from '../../hooks/useDialogFocus'

/**
 * Ceiling on the serialized description, checked before the write.
 *
 * Encryption turns this into roughly 1.33x as much base64, and the document
 * shares a 1 MiB Firestore document with the plain-text mirror, so the limit has
 * to sit well below both that and the 700 KB cap firestore.rules enforces on the
 * ciphertext. 300k characters is around fifty thousand words — generous for a
 * memory, and it fails with a message instead of an opaque Firestore error.
 */
const MAX_RICH_DOC_CHARS = 300_000

function buildInitialImages(memory) {
  if (memory?.images?.length) {
    // Carry each image's existing thumb along so an edit that reorders or
    // removes photos rewrites `thumbs` in step instead of orphaning it.
    const thumbs = thumbsFor(memory)
    return memory.images.map((url, i) => ({
      id: `init-img-${i}`,
      preview: url,
      url,
      thumbUrl: thumbs[i] || '',
      uploading: false,
    }))
  }
  if (memory?.imageUrl) {
    return [{ id: 'init-img-0', preview: memory.imageUrl, url: memory.imageUrl, uploading: false }]
  }
  return []
}

function buildInitialVideos(memory) {
  if (memory?.videos?.length) {
    return memory.videos.map((v, i) => ({
      id: `init-vid-${i}`,
      preview: v.url,
      url: v.url,
      publicId: v.publicId,
      title: v.title || '',
      ...videoPosterFields(v),
      uploading: false,
    }))
  }
  return []
}

/**
 * `memory` edits an existing memory. For a new one, `defaults` pre-fills the
 * form fields and `initialFiles` are uploaded as photos on open — the same path
 * as picking them by hand, so they get thumbnails and blur-up previews too.
 *
 * `draft` is a plaintext, document-shaped pre-fill, media included, handed over
 * by the moment modal's type switch. `onSwitchType`, when given, shows the
 * Memory / Moment switch; `converting` says saving will turn an existing moment
 * into this memory.
 */
export default function PostMemoryModal({
  memory,
  defaults,
  draft,
  converting,
  initialFiles,
  onClose,
  onSave,
  onSwitchType,
}) {
  const { t } = useTranslation('memory')
  const { encryptionKey, memoryCardStyle } = useAuth()
  const {
    images,
    videos,
    setVideos,
    addImage,
    addVideo,
    removeImage,
    moveImage,
    removeVideo,
    moveVideo,
    videoError,
    imageError,
    hasUploading,
  } = useMediaUploader(encryptionKey, {
    initialImages: buildInitialImages(memory || draft),
    initialVideos: buildInitialVideos(memory || draft),
    videoPosters: true,
  })

  const seed = memory || draft
  const [form, setForm] = useState({
    title: seed?.title || defaults?.title || '',
    quote: memory?.quote || '',
    category: seed?.category || defaults?.category || '',
    location: seed?.location || '',
    authorName: memory?.authorName || '',
    featured: memory?.featured || false,
    polaroidBorder: resolvePolaroidBorder(memory?.polaroidBorder),
    // The day as this device sees it: toISOString() gave the UTC day, so just
    // after midnight in Europe a new memory defaulted to yesterday.
    date: dayFromStored(seed?.date) || localToday(),
  })

  // The description document, and whether it has been decrypted yet.
  //
  // The home feed hands this modal a memory whose `contentRich` is still
  // ciphertext — the feed listener skips that field on purpose. So for an
  // existing memory the editor must not mount until the effect below has
  // decrypted it, or it would seed itself from ciphertext and then overwrite
  // the real description on save.
  const [richDoc, setRichDoc] = useState(
    memory ? null : draft?.content ? plainTextToRich(draft.content) : { ...EMPTY_RICH_DOC }
  )
  const [richReady, setRichReady] = useState(!memory)
  const [pendingInline, setPendingInline] = useState(0)
  const [saveError, setSaveError] = useState('')

  // The memory comes from the feed, whose text is decrypted but whose rich
  // description is not. Only that is left to do: decrypting the rest again
  // would fail, now that a value that does not decrypt is no longer handed back
  // as it is.
  useEffect(() => {
    if (!memory) return
    let cancelled = false
    const seed = async () => {
      const decrypted = await decryptMemoryRich(encryptionKey, memory)
      if (cancelled) return
      setForm((prev) => ({
        ...prev,
        title: decrypted.title || '',
        quote: decrypted.quote || '',
        category: decrypted.category || '',
        location: decrypted.location || '',
        authorName: decrypted.authorName || '',
      }))
      // A memory written before this feature has no document — seed the editor
      // from its plain text so nothing is lost when it is saved again.
      setRichDoc(
        isRichDoc(decrypted.contentRich)
          ? decrypted.contentRich
          : plainTextToRich(decrypted.content || '')
      )
      setRichReady(true)
    }
    seed()
    return () => {
      cancelled = true
    }
  }, [memory, encryptionKey])

  // Once only: a ref survives StrictMode's effect replay, so the files are not
  // uploaded twice.
  const initialFilesQueuedRef = useRef(false)
  useEffect(() => {
    if (initialFilesQueuedRef.current || !initialFiles?.length) return
    initialFilesQueuedRef.current = true
    initialFiles.forEach((file) => addImage(file))
  }, [initialFiles, addImage])

  const [voiceMemos, setVoiceMemos] = useState(memory?.voiceMemos || [])
  const [showRecorder, setShowRecorder] = useState(false)
  const [saving, setSaving] = useState(false)
  const dialogRef = useRef(null)
  const titleId = useId()
  const formId = useId()
  useDialogFocus(dialogRef, true, undefined, { onEscape: saving ? undefined : onClose })
  const fileInputRef = useRef(null)
  const cameraInputRef = useRef(null)
  const videoFileInputRef = useRef(null)
  const videoCameraInputRef = useRef(null)

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target
    setForm((prev) => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value,
    }))
  }

  const handleImagePick = async (e, inputRef) => {
    const files = Array.from(e.target.files || [])
    if (!files.length) return
    if (inputRef?.current) inputRef.current.value = ''
    await Promise.all(files.map((file) => addImage(file)))
  }

  const handleVideoPick = async (e, inputRef) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (inputRef?.current) inputRef.current.value = ''
    await addVideo(file)
  }

  const handleVideoTitleChange = (id, title) => {
    setVideos((prev) => prev.map((v) => (v.id === id ? { ...v, title } : v)))
  }

  const handleSwitchType = () => {
    onSwitchType(
      memoryFormToMomentDraft({
        form,
        storyText: isRichDoc(richDoc) ? richToPlainText(richDoc) : '',
        images,
        videos,
      })
    )
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setSaveError('')

    // Belt and braces: media still uploading has no URL yet. The submit button
    // is already disabled while any upload is in flight, and the blob: preview
    // never enters the document (see previewStore), so this only ever drops a
    // node the user abandoned.
    const doc = stripPendingMedia(isRichDoc(richDoc) ? richDoc : { ...EMPTY_RICH_DOC })

    // Serialized here, not in the encryption layer: contentRich must reach
    // Firestore as a string so it rides the ordinary encryptFields path.
    const contentRich = JSON.stringify(doc)
    if (contentRich.length > MAX_RICH_DOC_CHARS) {
      setSaveError(t('richEditor.tooLarge'))
      return
    }

    setSaving(true)

    try {
      const readyImages = images.filter((img) => img.url)
      const imageUrls = readyImages.map((img) => img.url)
      const readyVideos = videos.filter((v) => v.url)
      const thumbs = buildThumbs(readyImages)

      const data = {
        ...form,
        contentRich,
        // Derived mirror. Every preview surface — feed cards, timeline, Web
        // Share — reads `content`, so it is rewritten from the document on each
        // save rather than edited directly.
        content: richToPlainText(doc),
        images: imageUrls,
        // Additive: written only when at least one image has a thumbnail, and
        // always positionally aligned with `images`.
        ...(thumbs ? { thumbs } : {}),
        // Same contract again for the blur-up previews, which are encrypted
        // data URLs carried on the document rather than uploaded assets.
        ...tinyPreviewsUpdate(readyImages, memory?.id ? memory.images || [] : null),
        imageUrl: imageUrls[0] || '',
        date: Timestamp.fromDate(storedFromDay(form.date)),
        voiceMemos,
        videos: readyVideos.map((v) => ({ url: v.url, publicId: v.publicId, title: v.title, ...videoPosterFields(v) })),
      }

      if (memory?.id) {
        await onSave(memory.id, data)
      } else {
        await onSave(data)
      }
      onClose()
    } catch (err) {
      devError('Failed to save memory:', err)
      setSaveError(t('postMemory.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />

      {/* Modal */}
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className="relative bg-warm-white rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-cream-dark sticky top-0 bg-warm-white rounded-t-2xl z-10">
          <h2 id={titleId} className="text-lg font-bold text-bark">
            {memory ? t('postMemory.titleEdit') : t('postMemory.titleNew')}
          </h2>
          <button
            aria-label={t('common:a11y.close')}
            onClick={onClose}
            className="text-bark-muted hover:text-bark"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {onSwitchType && (
            <div>
              <EntryTypeSwitch
                value="memory"
                onChange={handleSwitchType}
                disabled={saving || hasUploading || pendingInline > 0 || !richReady}
              />
              {converting && (
                <p className="text-xs text-bark-muted mt-2">{t('entryType.toMemoryHint')}</p>
              )}
            </div>
          )}

          {/* Multi-image upload */}
          <div>
            <label className="block text-sm font-medium text-bark mb-2">{t('postMemory.photos')}</label>
            <SortableMediaTiles kind="photo" items={images} onRemove={removeImage} onMove={moveImage}>
              {/* Add photo button */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-20 h-20 rounded-xl border-2 border-dashed border-bark-muted flex flex-col items-center justify-center gap-1 hover:border-kaydo hover:bg-cream-dark/50 transition-colors flex-shrink-0"
              >
                {images.length === 0 ? (
                  <>
                    <ImageIcon className="w-6 h-6 text-bark-muted" />
                    <span className="text-xs text-bark-muted text-center leading-tight">{t('postMemory.addPhoto')}</span>
                  </>
                ) : (
                  <Plus className="w-6 h-6 text-bark-muted" />
                )}
              </button>

              {/* Take photo button - mobile only */}
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="w-20 h-20 rounded-xl border-2 border-dashed border-bark-muted flex flex-col items-center justify-center gap-1 hover:border-kaydo hover:bg-cream-dark/50 transition-colors flex-shrink-0 lg:hidden"
              >
                <Camera className="w-6 h-6 text-bark-muted" />
                <span className="text-xs text-bark-muted text-center leading-tight">{t('postMemory.camera')}</span>
              </button>
            </SortableMediaTiles>
            {imageError && (
              <p role="alert" className="text-xs text-kaydo mt-1">{imageError}</p>
            )}
          </div>

          {/* Video upload */}
          <div>
            <label className="block text-sm font-medium text-bark mb-2">
              {t('postMemory.videos')} <span className="text-bark-muted font-normal">{t('postMemory.videosHint')}</span>
            </label>

            <SortableVideoList
              videos={videos}
              onTitleChange={handleVideoTitleChange}
              onRemove={removeVideo}
              onMove={moveVideo}
            />

            {/* Add video / Record video buttons */}
            <div className="flex gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => videoFileInputRef.current?.click()}
                className="flex items-center gap-2 px-3 py-2 rounded-xl border-2 border-dashed border-bark-muted text-sm text-bark-muted hover:border-kaydo hover:text-kaydo transition-colors"
              >
                <Video className="w-4 h-4" />
                {t('postMemory.addVideo')}
              </button>

              {/* Record video button - mobile only */}
              <button
                type="button"
                onClick={() => videoCameraInputRef.current?.click()}
                className="flex items-center gap-2 px-3 py-2 rounded-xl border-2 border-dashed border-bark-muted text-sm text-bark-muted hover:border-kaydo hover:text-kaydo transition-colors lg:hidden"
              >
                <Camera className="w-4 h-4" />
                {t('postMemory.recordVideo')}
              </button>
            </div>
            {videoError && (
              <p role="alert" className="text-xs text-kaydo mt-1">{videoError}</p>
            )}
          </div>

          {/* Voice Memos */}
          <div>
            <label className="block text-sm font-medium text-bark mb-2">{t('postMemory.voiceMemosLabel')}</label>

            {/* Existing memos list */}
            {voiceMemos.length > 0 && (
              <div className="space-y-2 mb-3">
                {voiceMemos.map((memo, i) => (
                  <div key={memo.publicId || i} className="flex items-center gap-2 bg-cream-dark rounded-xl px-3 py-2">
                    <Mic className="w-4 h-4 text-kaydo flex-shrink-0" />
                    <span className="text-sm text-bark flex-1 truncate">
                      {memo.title || t('postMemory.voiceMemoFallback', { index: i + 1 })}
                    </span>
                    <button
                      aria-label={t('common:a11y.removeVoiceMemo')}
                      type="button"
                      onClick={() => setVoiceMemos((prev) => prev.filter((_, j) => j !== i))}
                      className="text-bark-muted hover:text-red-500 transition-colors"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Recorder (toggle) */}
            {showRecorder ? (
              <VoiceMemoRecorder
                onMemoAdded={(memo) => {
                  setVoiceMemos((prev) => [...prev, memo])
                  setShowRecorder(false)
                }}
              />
            ) : (
              <button
                type="button"
                onClick={() => setShowRecorder(true)}
                className="flex items-center gap-2 px-3 py-2 rounded-xl border-2 border-dashed border-bark-muted text-sm text-bark-muted hover:border-kaydo hover:text-kaydo transition-colors"
              >
                <Mic className="w-4 h-4" />
                {t('postMemory.addVoiceMemo')}
              </button>
            )}
          </div>

          {/* Title */}
          <div>
            <label htmlFor={`${formId}-title`} className="block text-sm font-medium text-bark mb-1">{t('postMemory.titleLabel')}</label>
            <input id={`${formId}-title`}
              name="title"
              value={form.title}
              onChange={handleChange}
              placeholder={t('postMemory.titlePlaceholder')}
              className="w-full px-4 py-2.5 bg-cream-dark rounded-xl text-bark placeholder-bark-muted outline-none focus:ring-2 focus:ring-kaydo/30"
              required
            />
          </div>

          {/* Story content — text with photos, videos and voice memos inline */}
          <div>
            <label className="block text-sm font-medium text-bark mb-1">{t('postMemory.storyLabel')}</label>
            {richReady ? (
              <RichTextEditorLazy
                value={richDoc}
                onChange={setRichDoc}
                onPendingChange={setPendingInline}
                disabled={saving}
              />
            ) : (
              <EditorSkeleton />
            )}
          </div>

          {/* Quote */}
          <div>
            <label htmlFor={`${formId}-quote`} className="block text-sm font-medium text-bark mb-1">
              {t('postMemory.quoteLabel')} <span className="text-bark-muted font-normal">{t('postMemory.quoteHint')}</span>
            </label>
            <input id={`${formId}-quote`}
              name="quote"
              value={form.quote}
              onChange={handleChange}
              placeholder={t('postMemory.quotePlaceholder')}
              className="w-full px-4 py-2.5 bg-cream-dark rounded-xl text-bark placeholder-bark-muted outline-none focus:ring-2 focus:ring-kaydo/30"
            />
          </div>

          {/* Two columns: Category & Location */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${formId}-category`} className="block text-sm font-medium text-bark mb-1">{t('postMemory.categoryLabel')}</label>
              <input id={`${formId}-category`}
                name="category"
                value={form.category}
                onChange={handleChange}
                placeholder={t('postMemory.categoryPlaceholder')}
                className="w-full px-4 py-2.5 bg-cream-dark rounded-xl text-bark placeholder-bark-muted outline-none focus:ring-2 focus:ring-kaydo/30"
              />
            </div>
            <div>
              <label htmlFor={`${formId}-location`} className="block text-sm font-medium text-bark mb-1">{t('postMemory.locationLabel')}</label>
              <input id={`${formId}-location`}
                name="location"
                value={form.location}
                onChange={handleChange}
                placeholder={t('postMemory.locationPlaceholder')}
                className="w-full px-4 py-2.5 bg-cream-dark rounded-xl text-bark placeholder-bark-muted outline-none focus:ring-2 focus:ring-kaydo/30"
              />
            </div>
          </div>

          {/* Two columns: Date & Author */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${formId}-date`} className="block text-sm font-medium text-bark mb-1">{t('postMemory.dateLabel')}</label>
              <input id={`${formId}-date`}
                type="date"
                name="date"
                value={form.date}
                onChange={handleChange}
                className="w-full px-4 py-2.5 bg-cream-dark rounded-xl text-bark outline-none focus:ring-2 focus:ring-kaydo/30"
              />
            </div>
            <div>
              <label htmlFor={`${formId}-authorName`} className="block text-sm font-medium text-bark mb-1">{t('postMemory.sharedByLabel')}</label>
              <input id={`${formId}-authorName`}
                name="authorName"
                value={form.authorName}
                onChange={handleChange}
                placeholder={t('postMemory.sharedByPlaceholder')}
                className="w-full px-4 py-2.5 bg-cream-dark rounded-xl text-bark placeholder-bark-muted outline-none focus:ring-2 focus:ring-kaydo/30"
              />
            </div>
          </div>

          {/* Featured toggle */}
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              name="featured"
              checked={form.featured}
              onChange={handleChange}
              className="w-4 h-4 rounded accent-kaydo"
            />
            <span className="text-sm text-bark">{t('postMemory.featured')}</span>
          </label>

          {/* Per-card polaroid border — only visible when polaroid style is active */}
          {memoryCardStyle === 'polaroid' && (
            <PolaroidBorderEditor
              value={form.polaroidBorder}
              onChange={(next) => setForm((prev) => ({ ...prev, polaroidBorder: next }))}
            />
          )}

          {saveError && (
            <p className="flex items-center gap-1.5 text-sm text-red-600" role="alert">
              <X className="w-4 h-4 flex-shrink-0" /> {saveError}
            </p>
          )}

          {/* Submit */}
          <button
            type="submit"
            disabled={saving || hasUploading || pendingInline > 0 || !richReady}
            className="btn-kaydo w-full flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {saving ? (
              <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : hasUploading || pendingInline > 0 ? (
              <>
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                {t('postMemory.uploading')}
              </>
            ) : converting ? (
              t('entryType.convertToMemory')
            ) : (
              memory ? t('postMemory.saveChanges') : t('postMemory.shareMemory')
            )}
          </button>
        </form>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={(e) => handleImagePick(e, fileInputRef)}
        className="hidden"
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => handleImagePick(e, cameraInputRef)}
        className="hidden"
      />
      <input
        ref={videoFileInputRef}
        type="file"
        accept="video/*"
        onChange={(e) => handleVideoPick(e, videoFileInputRef)}
        className="hidden"
      />
      <input
        ref={videoCameraInputRef}
        type="file"
        accept="video/*"
        capture="environment"
        onChange={(e) => handleVideoPick(e, videoCameraInputRef)}
        className="hidden"
      />
    </div>
  )
}
