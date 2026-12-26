import { useState, useRef, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Mic, Play, Pause } from 'lucide-react'
import EncryptedAudio from '../media/EncryptedAudio'

/**
 * Exported so inline voice memos inside a rich description reuse this player
 * rather than growing a second seek/progress implementation. See RichContent.
 */
export function SingleMemoPlayer({ memo }) {
  const { t } = useTranslation('memory')
  // The recording is fetched and decrypted on the first tap, not when the page
  // opens: an encrypted file cannot stream, so every memo on a page used to be
  // downloaded whole on arrival, alongside the page's photos. Its length is
  // stored with it, so the player shows it before then.
  const [requested, setRequested] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const [progress, setProgress] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(memo.duration || 0)
  const audioRef = useRef(null)

  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    const onMeta = () => setDuration(Math.round(el.duration) || memo.duration || 0)
    const onTime = () => {
      setCurrentTime(Math.round(el.currentTime))
      setProgress(el.duration ? (el.currentTime / el.duration) * 100 : 0)
    }
    const onEnded = () => { setIsPlaying(false); setProgress(0); setCurrentTime(0) }
    el.addEventListener('loadedmetadata', onMeta)
    el.addEventListener('timeupdate', onTime)
    el.addEventListener('ended', onEnded)
    return () => {
      el.removeEventListener('loadedmetadata', onMeta)
      el.removeEventListener('timeupdate', onTime)
      el.removeEventListener('ended', onEnded)
    }
  }, [memo.duration, requested])

  const togglePlay = () => {
    if (!requested) {
      // The element mounts with autoPlay and starts once its file is ready.
      setRequested(true)
      setIsPlaying(true)
      return
    }
    const el = audioRef.current
    if (!el) return
    if (isPlaying) {
      el.pause()
      setIsPlaying(false)
    } else {
      el.play()
      setIsPlaying(true)
    }
  }

  const handleSeek = (e) => {
    const el = audioRef.current
    if (!el || !el.duration) return
    const rect = e.currentTarget.getBoundingClientRect()
    const ratio = (e.clientX - rect.left) / rect.width
    el.currentTime = ratio * el.duration
  }

  // The bar answers to the arrow keys as well as to a click, five seconds a
  // step, Home and End to either end: it was reachable by mouse only.
  const handleSeekKey = (e) => {
    const el = audioRef.current
    if (!el || !el.duration) return
    const step = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[e.key]
    let next
    if (step != null) next = el.currentTime + step
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = el.duration
    else return
    e.preventDefault()
    el.currentTime = Math.min(Math.max(next, 0), el.duration)
  }

  const formatTime = (s) => {
    const m = Math.floor(s / 60).toString().padStart(2, '0')
    const sec = Math.floor(s % 60).toString().padStart(2, '0')
    return `${m}:${sec}`
  }

  return (
    <div className="flex items-center gap-3 bg-cream-dark rounded-xl px-4 py-3">
      {requested && <EncryptedAudio src={memo.url} audioRef={audioRef} autoPlay />}

      <button
        type="button"
        onClick={togglePlay}
        aria-label={isPlaying ? t('voiceMemos.pause') : t('voiceMemos.play')}
        className="w-9 h-9 rounded-full bg-kaydo flex items-center justify-center text-white hover:bg-kaydo-dark transition-colors flex-shrink-0"
      >
        {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
      </button>

      <div className="flex-1 min-w-0">
        {memo.title && (
          <p className="text-xs font-medium text-bark mb-1 truncate">{memo.title}</p>
        )}
        {/* Progress bar */}
        <div
          role="slider"
          tabIndex={0}
          aria-label={memo.title || t('voiceMemos.position')}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration) || 0}
          aria-valuenow={currentTime}
          aria-valuetext={`${formatTime(currentTime)} / ${formatTime(duration)}`}
          className="h-1.5 bg-bark/15 rounded-full cursor-pointer relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kaydo focus-visible:ring-offset-2"
          onClick={handleSeek}
          onKeyDown={handleSeekKey}
        >
          <div
            className="h-full bg-kaydo rounded-full transition-all"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      <span className="text-xs text-bark-muted tabular-nums flex-shrink-0">
        {formatTime(isPlaying ? currentTime : duration)}
      </span>
    </div>
  )
}

export default function VoiceMemoPlayer({ voiceMemos }) {
  const { t } = useTranslation('memory')
  if (!voiceMemos?.length) return null

  return (
    <div className="mt-8">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-bark mb-3">
        <Mic className="w-4 h-4 text-kaydo" aria-hidden="true" />
        {t('voiceMemos.heading')}
        <span className="text-bark-muted font-normal">({voiceMemos.length})</span>
      </h3>
      <div className="space-y-2">
        {voiceMemos.map((memo, i) => (
          <SingleMemoPlayer key={memo.publicId || i} memo={memo} />
        ))}
      </div>
    </div>
  )
}
