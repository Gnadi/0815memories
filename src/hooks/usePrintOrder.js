import { useEffect, useRef, useState } from 'react'
import { uploadPrintFile } from '../utils/printUpload'
import { createPrintCheckout } from '../utils/printCheckout'
import { devError } from '../utils/devLog'

/**
 * The road from "Order" to a Peecho checkout, shared by the printed scrapbook
 * (components/scrapbook/PrintOrderModal) and the birth sky poster
 * (components/sky/PosterOrderModal): render the print file, upload it, have
 * the createPrintCheckout function open a checkout, and on a failure retry
 * only the step that failed. The two dialogs carried a copy each and had
 * begun to drift apart; a fix to one now reaches both.
 *
 * `render({ isCancelled })` makes the print file: { pdf, thumbnail,
 * pageCount, format }, or null when the person cancelled. `checkoutFields`
 * goes into the checkout request beside the file (product, title, currency,
 * language). `onCheckoutReady` is told once the link is there.
 *
 * @returns {{
 *   phase: 'intro'|'rendering'|'uploading'|'checkout'|'ready'|'error',
 *   busy: boolean, uploaded: number, file: { printId: string, pdfUrl: string }|null, checkout: { checkoutUrl: string, expiresAt: string }|null,
 *   failedAt: 'file'|'checkout'|null, quotaUsed: boolean, missingPhotoPage: number|null,
 *   prepare: () => Promise<void>, retry: () => void, cancel: () => void,
 * }}
 */
export default function usePrintOrder({ familyId, render, checkoutFields, onCheckoutReady }) {
  const [phase, setPhase] = useState('intro')
  const [uploaded, setUploaded] = useState(0)
  // The uploaded print file, kept so a failed checkout can be retried alone.
  const [file, setFile] = useState(null)
  const [checkout, setCheckout] = useState(null)
  // Where it went wrong: 'file' (render or upload) or 'checkout' (Peecho).
  const [failedAt, setFailedAt] = useState(null)
  // The family has used its print uploads for now.
  const [quotaUsed, setQuotaUsed] = useState(false)
  // The page a photo could not be loaded for, when that is what went wrong.
  const [missingPhotoPage, setMissingPhotoPage] = useState(null)
  const cancelledRef = useRef(false)

  // Leaving the dialog, however it happens, stops a render or upload under way.
  useEffect(() => () => { cancelledRef.current = true }, [])

  const isCancelled = () => cancelledRef.current

  const openCheckout = async (printFile) => {
    setPhase('checkout')
    try {
      const result = await createPrintCheckout({
        ...checkoutFields,
        familyId,
        printId: printFile.printId,
        pageCount: printFile.pageCount,
        format: printFile.format,
      })
      if (isCancelled()) return
      setCheckout(result)
      setPhase('ready')
      onCheckoutReady?.()
    } catch (err) {
      if (isCancelled()) return
      devError('Creating the Peecho checkout failed', err)
      setFailedAt('checkout')
      setPhase('error')
    }
  }

  const prepare = async () => {
    cancelledRef.current = false
    setFailedAt(null)
    setQuotaUsed(false)
    setMissingPhotoPage(null)
    setPhase('rendering')
    let printFile
    try {
      // Let the dialog show its busy state before the canvas work blocks the thread.
      await new Promise((resolve) => setTimeout(resolve, 30))
      const rendering = await render({ isCancelled })
      if (!rendering || isCancelled()) return
      setUploaded(0)
      setPhase('uploading')
      const upload = await uploadPrintFile({
        familyId,
        pdf: rendering.pdf,
        thumbnail: rendering.thumbnail,
        onProgress: setUploaded,
        isCancelled,
      })
      if (!upload || isCancelled()) return
      printFile = { ...upload, pageCount: rendering.pageCount, format: rendering.format }
      setFile(printFile)
    } catch (err) {
      if (isCancelled()) return
      devError('Preparing the print file failed', err)
      if (err?.code === 'missing-photos') setMissingPhotoPage(err.page)
      if (err?.code === 'print-quota') setQuotaUsed(true)
      setFailedAt('file')
      setPhase('error')
      return
    }
    await openCheckout(printFile)
  }

  const retry = () => {
    cancelledRef.current = false
    if (failedAt === 'checkout' && file) {
      setFailedAt(null)
      openCheckout(file)
    } else {
      prepare()
    }
  }

  const cancel = () => { cancelledRef.current = true }

  const busy = phase === 'rendering' || phase === 'uploading' || phase === 'checkout'
  return { phase, busy, uploaded, file, checkout, failedAt, quotaUsed, missingPhotoPage, prepare, retry, cancel }
}
