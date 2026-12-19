import { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { db } from '../../config/firebase'
import { useAuth } from '../../context/AuthContext'
import { exportFileName, runNasExport } from '../../services/nasExport'
import { getFamily } from '../../services/family'
import { AlertTriangle, HardDrive, X } from 'lucide-react'

const IDLE = { phase: '', current: 0, total: 0 }

/**
 * Ask where the archive goes, while the click still counts as one.
 *
 * Written to a chosen file, the archive streams to disk instead of being held
 * whole in memory (runNasExport). The picker must open now: after minutes of
 * downloading, the browser no longer lets the page ask. Browsers without it get
 * the archive as an ordinary download at the end. Resolves to undefined there,
 * and rejects with an AbortError when the person closes the picker.
 */
async function chooseFile() {
  if (typeof window.showSaveFilePicker !== 'function') return undefined
  return window.showSaveFilePicker({
    suggestedName: exportFileName(),
    types: [{ description: 'ZIP', accept: { 'application/zip': ['.zip'] } }],
  })
}

export default function NasExportButton() {
  // `user.uid` is only needed for Our Year, whose documents belong to two people
  // rather than to the family — everything else is scoped by familyId.
  const { familyId, encryptionKey, user } = useAuth()
  const { t } = useTranslation('settings')
  const [familyName, setFamilyName] = useState('')
  const [exporting, setExporting] = useState(false)
  const [progress, setProgress] = useState(IDLE)
  const [summary, setSummary] = useState(null)
  const [error, setError] = useState(null)
  const abortRef = useRef(null)

  useEffect(() => {
    if (!familyId || !db) return
    getFamily(familyId).then((family) => {
      if (family) setFamilyName(family.familyName || '')
    })
  }, [familyId])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort()
    }
  }, [])

  const handleExport = async () => {
    setError(null)
    setSummary(null)
    let fileHandle
    try {
      fileHandle = await chooseFile()
    } catch (err) {
      if (err.name !== 'AbortError') setError(err.message || t('export.failed'))
      return
    }

    setExporting(true)
    setProgress({ phase: 'start', current: 0, total: 1 })

    const controller = new AbortController()
    abortRef.current = controller

    try {
      const result = await runNasExport({
        familyId,
        familyName,
        uid: user?.uid,
        encryptionKey,
        onProgress: setProgress,
        signal: controller.signal,
        fileHandle,
      })
      setSummary({ ...result, savedToFile: Boolean(fileHandle) })
    } catch (err) {
      if (err.name === 'AbortError') {
        setProgress(IDLE)
      } else {
        setError(err.message || t('export.failed'))
      }
    } finally {
      setExporting(false)
      abortRef.current = null
    }
  }

  const handleCancel = () => {
    if (abortRef.current) abortRef.current.abort()
  }

  const progressPercent =
    progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0

  if (exporting) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-bark" role="status">
          {t(`export.phase.${progress.phase}`, { current: progress.current, total: progress.total })}
        </p>
        <div className="w-full h-2.5 bg-cream-dark rounded-full overflow-hidden">
          <div
            className="h-full bg-kaydo rounded-full transition-all duration-300"
            style={{ width: `${progress.phase === 'zip' ? 100 : progressPercent}%` }}
          />
        </div>
        <button
          type="button"
          onClick={handleCancel}
          className="flex items-center gap-1.5 text-sm text-bark-muted hover:text-kaydo transition-colors"
        >
          <X className="w-3.5 h-3.5" />
          {t('common:buttons.cancel')}
        </button>
      </div>
    )
  }

  if (progress.phase === 'done') {
    const incomplete = summary && (summary.failedDownloads > 0 || summary.stillSealed > 0)
    return (
      <div className="space-y-3">
        <p className={`text-sm ${incomplete ? 'text-bark' : 'text-green-700'}`}>
          {t(summary?.savedToFile ? 'export.completeSaved' : 'export.complete')}
        </p>
        {incomplete && (
          <div role="alert" className="flex gap-2 text-sm text-amber-900 bg-amber-50 px-3 py-2 rounded-lg">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              {summary.failedDownloads > 0 && (
                <p>
                  {t('export.missingFiles', {
                    count: summary.failedDownloads,
                    total: summary.failedDownloads + summary.mediaFiles,
                  })}
                </p>
              )}
              {summary.stillSealed > 0 && (
                <p>{t('export.stillSealed', { count: summary.stillSealed })}</p>
              )}
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={() => {
            setProgress(IDLE)
            setSummary(null)
          }}
          className="btn-kaydo flex items-center gap-1.5 text-sm px-4"
        >
          <HardDrive className="w-4 h-4" />
          {t('export.exportAgain')}
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {error && (
        <p className="text-sm text-red-600 bg-red-50 px-3 py-2 rounded-lg">{error}</p>
      )}
      <button
        type="button"
        onClick={handleExport}
        className="btn-kaydo flex items-center gap-1.5 text-sm px-4"
      >
        <HardDrive className="w-4 h-4" />
        {t('export.download')}
      </button>
    </div>
  )
}
