import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useReloadGuard } from './useReloadGuard'
import { useTranslation } from 'react-i18next'
import { encryptAndUpload, encryptAndUploadWithThumb } from '../utils/encryptedUpload'
import {
  MAX_VIDEO_DURATION_SECONDS,
  MAX_PLAINTEXT_BYTES,
  formatBytes,
} from '../constants/media'
import { devError } from '../utils/devLog'
import { createVideoPoster } from '../utils/imageThumbnail'

// Turns whatever the upload pipeline threw into something a person can act on.
// Anything else would leave the user staring at a spinner that ends in nothing,
// which is exactly the bug this replaces.
export function uploadErrorMessage(err, t) {
  if (err?.code === 'upload/too-large') {
    return t('upload.tooLarge', {
      size: formatBytes(err.size),
      limit: formatBytes(err.limit ?? MAX_PLAINTEXT_BYTES),
    })
  }
  if (err?.code === 'upload/quota') {
    return t(err.reason === 'storage' ? 'upload.storageFull' : 'upload.rateLimited')
  }
  return t('upload.failed')
}

// Probes a local video file for its duration without uploading. Returns 0 on
// failure so callers can decide whether to treat the file as invalid.
export function getVideoDuration(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.preload = 'metadata'
    video.onloadedmetadata = () => {
      URL.revokeObjectURL(url)
      resolve(video.duration)
    }
    video.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(0)
    }
    video.src = url
  })
}

// Moves the item with `id` to the slot `overId` holds. Works on ids rather
// than indexes so a reorder that lands while an upload is still swapping in its
// URL cannot move the wrong item.
export function moveById(items, id, overId) {
  const from = items.findIndex((item) => item.id === id)
  const to = items.findIndex((item) => item.id === overId)
  if (from < 0 || to < 0 || from === to) return items
  const next = [...items]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}

// The clip is what matters, so a poster that cannot be made or uploaded leaves
// the clip without one rather than failing it. Readers show a dark frame or an
// icon instead. Exported for the rich text editor, which uploads its inline
// clips itself.
export async function uploadVideoPoster(file, encryptionKey) {
  try {
    const frame = await createVideoPoster(file)
    return frame ? await encryptAndUpload(frame, encryptionKey) : null
  } catch (err) {
    devError('Video poster failed:', err)
    return null
  }
}

// A clip's poster, when it has one, travels with it from the form to the
// document and back. Clips from before posters have none, and no empty fields
// are written for them.
export function videoPosterFields(video) {
  return video?.posterUrl
    ? { posterUrl: video.posterUrl, posterPublicId: video.posterPublicId || '' }
    : {}
}

let nextId = 1
const generateId = () => `upl-${Date.now()}-${nextId++}`

// Shared state + handlers for encrypted image/video upload flows used by
// PostMemoryModal, PostMomentModal, and CreateBlackBoxPage. Eliminates ~200
// lines of duplicated temp-id tracking and error handling.
export function useMediaUploader(encryptionKey, {
  initialImages = [],
  initialVideos = [],
  maxVideoDurationSec = MAX_VIDEO_DURATION_SECONDS,
  // A poster is one frame of the clip, uploaded encrypted beside it. The clip
  // itself is encrypted, so this upload is the only time a frame can be had.
  // Only the forms whose clips are shown with one ask for it; elsewhere it
  // would be a file nobody sees.
  videoPosters = false,
} = {}) {
  const { t } = useTranslation('common')
  const [images, setImages] = useState(initialImages)
  const [videos, setVideos] = useState(initialVideos)
  const [videoError, setVideoError] = useState('')
  const [imageError, setImageError] = useState('')

  // The preview URLs this hook made. Each holds its File until it is revoked,
  // and a camera or canvas blob lives in memory: a long session of picking
  // and discarding photos used to grow until a mobile browser dropped the tab.
  // A preview goes once no item shows it any more (removed, failed, replaced
  // through setImages) and all of them when the form closes.
  const previews = useRef(new Set())
  const makePreview = useCallback((file) => {
    const url = URL.createObjectURL(file)
    previews.current.add(url)
    return url
  }, [])
  useEffect(() => {
    const shown = new Set([...images, ...videos].map((item) => item.preview))
    for (const url of previews.current) {
      if (shown.has(url)) continue
      URL.revokeObjectURL(url)
      previews.current.delete(url)
    }
  }, [images, videos])
  useEffect(() => {
    const made = previews.current
    return () => {
      for (const url of made) URL.revokeObjectURL(url)
      made.clear()
    }
  }, [])

  const addImage = useCallback(async (file) => {
    if (!file) return null
    setImageError('')

    if (file.size > MAX_PLAINTEXT_BYTES) {
      setImageError(
        t('upload.tooLarge', {
          size: formatBytes(file.size),
          limit: formatBytes(MAX_PLAINTEXT_BYTES),
        })
      )
      return null
    }

    const preview = makePreview(file)
    const tempId = generateId()
    setImages((prev) => [...prev, { id: tempId, preview, url: '', uploading: true }])

    try {
      // Images get a second, downscaled encrypted asset so grids and story
      // circles stop pulling the full-resolution original. thumbUrl is '' when
      // one could not be made; every reader falls back to `url`.
      // tinyPreview rides along too: an encrypted ~20px data URL that is stored
      // on the document rather than uploaded, so the feed can show a blurred
      // version of the real photo with no request at all.
      const { url, publicId, thumbUrl, thumbPublicId, tinyPreview } =
        await encryptAndUploadWithThumb(file, encryptionKey)
      setImages((prev) =>
        prev.map((img) =>
          img.id === tempId
            ? { ...img, url, publicId, thumbUrl, thumbPublicId, tinyPreview, uploading: false }
            : img
        )
      )
      return { id: tempId, url, publicId, thumbUrl, thumbPublicId, tinyPreview }
    } catch (err) {
      devError('Image upload failed:', err)
      setImages((prev) => prev.filter((img) => img.id !== tempId))
      setImageError(uploadErrorMessage(err, t))
      return null
    }
  }, [encryptionKey, makePreview, t])

  const addVideo = useCallback(async (file) => {
    if (!file) return null
    setVideoError('')

    const duration = await getVideoDuration(file)
    if (duration > maxVideoDurationSec) {
      setVideoError(t('upload.videoTooLong', { seconds: maxVideoDurationSec }))
      return null
    }

    // A short clip is not automatically a small one: 13 seconds of 4K comes to
    // tens of megabytes, well past Cloudinary's raw cap. Checked here so the
    // message appears immediately rather than after a doomed upload.
    if (file.size > MAX_PLAINTEXT_BYTES) {
      setVideoError(
        t('upload.tooLarge', {
          size: formatBytes(file.size),
          limit: formatBytes(MAX_PLAINTEXT_BYTES),
        })
      )
      return null
    }

    const preview = makePreview(file)
    const tempId = generateId()
    setVideos((prev) => [
      ...prev,
      { id: tempId, preview, url: '', publicId: '', title: '', uploading: true },
    ])

    try {
      const [{ url, publicId }, poster] = await Promise.all([
        encryptAndUpload(file, encryptionKey),
        videoPosters ? uploadVideoPoster(file, encryptionKey) : null,
      ])
      const posterFields = poster ? { posterUrl: poster.url, posterPublicId: poster.publicId } : {}
      setVideos((prev) =>
        prev.map((v) =>
          v.id === tempId ? { ...v, url, publicId, ...posterFields, uploading: false } : v
        )
      )
      return { id: tempId, url, publicId, ...posterFields }
    } catch (err) {
      devError('Video upload failed:', err)
      setVideos((prev) => prev.filter((v) => v.id !== tempId))
      setVideoError(uploadErrorMessage(err, t))
      return null
    }
  }, [encryptionKey, makePreview, maxVideoDurationSec, videoPosters, t])

  const removeImage = useCallback((id) => {
    setImages((prev) => prev.filter((img) => img.id !== id))
  }, [])

  const moveImage = useCallback((id, overId) => {
    setImages((prev) => moveById(prev, id, overId))
  }, [])

  const removeVideo = useCallback((id) => {
    setVideos((prev) => prev.filter((v) => v.id !== id))
  }, [])

  const moveVideo = useCallback((id, overId) => {
    setVideos((prev) => moveById(prev, id, overId))
  }, [])

  const hasUploading = useMemo(
    () => images.some((img) => img.uploading) || videos.some((v) => v.uploading),
    [images, videos]
  )
  // An upload under way is lost to a reload.
  useReloadGuard(hasUploading)

  return {
    images,
    videos,
    setImages,
    setVideos,
    addImage,
    addVideo,
    removeImage,
    moveImage,
    removeVideo,
    moveVideo,
    videoError,
    setVideoError,
    imageError,
    setImageError,
    hasUploading,
  }
}
