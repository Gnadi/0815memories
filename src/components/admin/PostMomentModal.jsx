import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X, Plus, Image as ImageIcon, Video, Camera } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { devError } from '../../utils/devLog'
import { useMediaUploader } from '../../hooks/useMediaUploader'
import { thumbsFor, buildThumbs, tinyPreviewsUpdate } from '../../utils/mediaThumbs'
import { buildFocus } from '../../utils/mediaFocus'
import { momentFormToMemoryDraft } from '../../utils/entryConversion'
import EntryTypeSwitch from './EntryTypeSwitch'
import SortableMediaTiles from './SortableMediaTiles'
import FocusPicker from './FocusPicker'
import DictationField from '../../components/DictationField'
import { appendDictation } from '../../hooks/useDictation'
import useDialogFocus from '../../hooks/useDialogFocus'

function buildInitialImages(moment) {
  if (moment?.images?.length) {
    const thumbs = thumbsFor(moment)
    return moment.images.map((url, i) => ({
      id: `init-img-${i}`,
      preview: url,
      url,
      thumbUrl: thumbs[i] || '',
      focus: (Array.isArray(moment.focus) && moment.focus.length === moment.images.length && moment.focus[i]) || '',
      uploading: false,
    }))
  }
  return []
}

function buildInitialVideos(moment) {
  if (moment?.videos?.length) {
    return moment.videos.map((v, i) => ({
      id: `init-vid-${i}`,
      preview: v.url,
      url: v.url,
      publicId: v.publicId,
      posterUrl: v.posterUrl || '',
      posterPublicId: v.posterPublicId || '',
      uploading: false,
    }))
  }
  return []
}

// A clip's poster, when it has one, travels with it. Older clips have none,
// and no empty fields are written for them.
function videoField(v) {
  return {
    url: v.url,
    publicId: v.publicId,
    ...(v.posterUrl ? { posterUrl: v.posterUrl, posterPublicId: v.posterPublicId || '' } : {}),
  }
}

/**
 * `moment` edits an existing moment. `draft` pre-fills a new one — media
 * included — when the form arrives from the memory modal's type switch.
 * `onSwitchType`, when given, shows the Memory / Moment switch; `converting`
 * says saving will turn an existing memory into this moment.
 */
export default function PostMomentModal({ moment, draft, converting, onClose, onSave, onSwitchType }) {
  const { t } = useTranslation('memory')
  const { encryptionKey } = useAuth()
  const {
    images,
    videos,
    addImage,
    addVideo,
    removeImage,
    moveImage,
    setImages,
    removeVideo,
    moveVideo,
    videoError,
    imageError,
    hasUploading,
  } = useMediaUploader(encryptionKey, {
    initialImages: buildInitialImages(moment || draft),
    initialVideos: buildInitialVideos(moment || draft),
    videoPosters: true,
  })

  const seed = moment || draft
  const [form, setForm] = useState({
    caption: seed?.caption || '',
    category: seed?.category || '',
    location: seed?.location || '',
    label: seed?.label || '',
  })
  const [mediaError, setMediaError] = useState(false)
  const [saving, setSaving] = useState(false)
  const dialogRef = useRef(null)
  const titleId = useId()
  const formId = useId()
  useDialogFocus(dialogRef, true, undefined, { onEscape: saving ? undefined : onClose })
  const [saveError, setSaveError] = useState('')
  const [focusingId, setFocusingId] = useState(null)
  const fileInputRef = useRef(null)
  const cameraInputRef = useRef(null)
  const videoFileInputRef = useRef(null)
  const videoCameraInputRef = useRef(null)

  const isEditing = !!moment?.id

  const handleChange = (e) => {
    const { name, value } = e.target
    setForm((prev) => ({ ...prev, [name]: value }))
  }

  const handleImagePick = async (e, inputRef) => {
    const files = Array.from(e.target.files || [])
    if (!files.length) return
    if (inputRef?.current) inputRef.current.value = ''
    setMediaError(false)
    await Promise.all(files.map((file) => addImage(file)))
  }

  const handleVideoPick = async (e, inputRef) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (inputRef?.current) inputRef.current.value = ''
    setMediaError(false)
    await addVideo(file)
  }

  const handleSwitchType = () => {
    onSwitchType(momentFormToMemoryDraft({ form, images, videos, date: moment?.date }))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    const readyImages = images.filter((img) => img.url)
    const readyVideos = videos.filter((v) => v.url)
    if (readyImages.length === 0 && readyVideos.length === 0) {
      setMediaError(true)
      return
    }
    setSaveError('')
    setSaving(true)
    try {
      const thumbs = buildThumbs(readyImages)
      const focus = buildFocus(readyImages, isEditing)
      const data = {
        ...form,
        images: readyImages.map((img) => img.url),
        // Additive, positionally aligned with `images`; omitted when no image
        // has a thumbnail.
        ...(thumbs ? { thumbs } : {}),
        // Which part of each photo stays in view when a frame crops it.
        ...(focus ? { focus } : {}),
        ...tinyPreviewsUpdate(readyImages, isEditing ? moment.images || [] : null),
        videos: readyVideos.map(videoField),
      }
      if (isEditing) {
        await onSave(moment.id, data)
      } else {
        await onSave(data)
      }
      onClose()
    } catch (err) {
      devError('Failed to save moment:', err)
      setSaveError(t('postMoment.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />

      {/* Modal */}
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className="relative bg-warm-white rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-cream-dark sticky top-0 bg-warm-white rounded-t-2xl z-10">
          <h2 id={titleId} className="text-lg font-bold text-bark">
            {isEditing ? t('postMoment.titleEdit') : t('postMoment.titleNew')}
          </h2>
          <button aria-label={t('common:a11y.close')} onClick={onClose} className="text-bark-muted hover:text-bark">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {onSwitchType && (
            <div>
              <EntryTypeSwitch
                value="moment"
                onChange={handleSwitchType}
                disabled={saving || hasUploading}
              />
              {converting && (
                <p className="text-xs text-bark-muted mt-2">{t('entryType.toMomentHint')}</p>
              )}
            </div>
          )}

          {/* Multi-image upload */}
          <div>
            <label className="block text-sm font-medium text-bark mb-2">
              {t('postMoment.photos')}
            </label>
            <SortableMediaTiles
              kind="photo"
              items={images}
              onRemove={removeImage}
              onMove={moveImage}
              onAdjust={setFocusingId}
              className={mediaError ? 'p-2 ring-2 ring-kaydo rounded-xl' : ''}
            >
              {/* Add photo button */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-20 h-20 rounded-xl border-2 border-dashed border-bark-muted flex flex-col items-center justify-center gap-1 hover:border-kaydo hover:bg-cream-dark/50 transition-colors flex-shrink-0"
              >
                {images.length === 0 && videos.length === 0 ? (
                  <>
                    <ImageIcon className="w-6 h-6 text-bark-muted" />
                    <span className="text-xs text-bark-muted text-center leading-tight">{t('postMoment.addPhoto')}</span>
                  </>
                ) : (
                  <Plus className="w-5 h-5 text-bark-muted" />
                )}
              </button>

              {/* Take photo button - mobile only */}
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="w-20 h-20 rounded-xl border-2 border-dashed border-bark-muted flex flex-col items-center justify-center gap-1 hover:border-kaydo hover:bg-cream-dark/50 transition-colors flex-shrink-0 lg:hidden"
              >
                <Camera className="w-6 h-6 text-bark-muted" />
                <span className="text-xs text-bark-muted text-center leading-tight">{t('postMoment.camera')}</span>
              </button>
            </SortableMediaTiles>
            {imageError && (
              <p role="alert" className="text-xs text-kaydo mt-1">{imageError}</p>
            )}
          </div>

          {/* Video upload */}
          <div>
            <label className="block text-sm font-medium text-bark mb-2">
              {t('postMoment.shortVideos')} <span className="text-bark-muted font-normal">{t('postMoment.shortVideosHint')}</span>
            </label>
            <SortableMediaTiles kind="video" items={videos} onRemove={removeVideo} onMove={moveVideo}>
              {/* Add video button */}
              <button
                type="button"
                onClick={() => videoFileInputRef.current?.click()}
                className="w-20 h-20 rounded-xl border-2 border-dashed border-bark-muted flex flex-col items-center justify-center gap-1 hover:border-kaydo hover:bg-cream-dark/50 transition-colors flex-shrink-0"
              >
                <Video className="w-6 h-6 text-bark-muted" />
                <span className="text-xs text-bark-muted text-center leading-tight">{t('postMoment.addVideo')}</span>
              </button>

              {/* Record video button - mobile only */}
              <button
                type="button"
                onClick={() => videoCameraInputRef.current?.click()}
                className="w-20 h-20 rounded-xl border-2 border-dashed border-bark-muted flex flex-col items-center justify-center gap-1 hover:border-kaydo hover:bg-cream-dark/50 transition-colors flex-shrink-0 lg:hidden"
              >
                <Camera className="w-6 h-6 text-bark-muted" />
                <span className="text-xs text-bark-muted text-center leading-tight">{t('postMoment.record')}</span>
              </button>
            </SortableMediaTiles>
            {videoError && (
              <p role="alert" className="text-xs text-kaydo mt-1">{videoError}</p>
            )}
          </div>

          {mediaError && (
            <p role="alert" className="text-xs text-kaydo -mt-2">{t('postMoment.mediaRequired')}</p>
          )}

          {/* Caption */}
          <div>
            <label htmlFor={`${formId}-caption`} className="block text-sm font-medium text-bark mb-1">
              {t('postMoment.captionLabel')} <span className="text-kaydo">*</span>
            </label>
            <DictationField onText={(s) => setForm((p) => ({ ...p, caption: appendDictation(p.caption, s) }))}>
              <textarea
                id={`${formId}-caption`}
                name="caption"
                value={form.caption}
                onChange={handleChange}
                placeholder={t('postMoment.captionPlaceholder')}
                rows={3}
                className="w-full px-4 py-2.5 bg-cream-dark rounded-xl text-bark placeholder-bark-muted outline-none focus:ring-2 focus:ring-kaydo/30 resize-none pr-12"
                required
              />
            </DictationField>
          </div>

          {/* Category & Location */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${formId}-category`} className="block text-sm font-medium text-bark mb-1">{t('postMoment.categoryLabel')}</label>
              <input id={`${formId}-category`}
                name="category"
                value={form.category}
                onChange={handleChange}
                placeholder={t('postMoment.categoryPlaceholder')}
                className="w-full px-4 py-2.5 bg-cream-dark rounded-xl text-bark placeholder-bark-muted outline-none focus:ring-2 focus:ring-kaydo/30"
              />
            </div>
            <div>
              <label htmlFor={`${formId}-location`} className="block text-sm font-medium text-bark mb-1">{t('postMoment.locationLabel')}</label>
              <input id={`${formId}-location`}
                name="location"
                value={form.location}
                onChange={handleChange}
                placeholder={t('postMoment.locationPlaceholder')}
                className="w-full px-4 py-2.5 bg-cream-dark rounded-xl text-bark placeholder-bark-muted outline-none focus:ring-2 focus:ring-kaydo/30"
              />
            </div>
          </div>

          {/* Circle label */}
          <div>
            <label htmlFor={`${formId}-label`} className="block text-sm font-medium text-bark mb-1">
              {t('postMoment.labelLabel')} <span className="text-bark-muted font-normal">{t('postMoment.labelHint')}</span>
            </label>
            <input id={`${formId}-label`}
              name="label"
              value={form.label}
              onChange={handleChange}
              placeholder={t('postMoment.labelPlaceholder')}
              className="w-full px-4 py-2.5 bg-cream-dark rounded-xl text-bark placeholder-bark-muted outline-none focus:ring-2 focus:ring-kaydo/30"
            />
            <p className="text-xs text-bark-muted mt-1">
              {t('postMoment.labelHelp')}
            </p>
          </div>

          {saveError && (
            <p className="flex items-center gap-1.5 text-sm text-red-600" role="alert">
              <X className="w-4 h-4 flex-shrink-0" /> {saveError}
            </p>
          )}

          {/* Submit */}
          <button
            type="submit"
            disabled={saving || hasUploading}
            className="btn-kaydo w-full flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {saving ? (
              <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : hasUploading ? (
              <>
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                {t('postMoment.uploading')}
              </>
            ) : converting ? (
              t('entryType.convertToMoment')
            ) : isEditing ? (
              t('postMoment.saveChanges')
            ) : (
              t('postMoment.shareMoment')
            )}
          </button>
        </form>
      </div>

      {focusingId && (
        <FocusPicker
          item={images.find((img) => img.id === focusingId)}
          onClose={() => setFocusingId(null)}
          onSave={(focus) => {
            setImages((prev) => prev.map((img) => (img.id === focusingId ? { ...img, focus } : img)))
            setFocusingId(null)
          }}
        />
      )}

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
