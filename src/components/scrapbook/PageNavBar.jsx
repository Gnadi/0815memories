import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, ChevronDown, Plus, Trash2 } from 'lucide-react'
import useDialogFocus from '../../hooks/useDialogFocus'

/**
 * Previous page · Page X · Next page — the row just under the canvas.
 * Clicking the centre label opens a small page index sheet.
 */
export default function PageNavBar({
  pages,
  currentPageIndex,
  onSwitchPage,
  onAddPage,
  onDeletePage,
}) {
  const { t } = useTranslation('scrapbook')
  const [open, setOpen] = useState(false)
  const sheetRef = useRef(null)
  const titleId = useId()
  useDialogFocus(sheetRef, open, undefined, { onEscape: () => setOpen(false) })
  const pageLabel = currentPageIndex === 0
    ? t('pageNav.coverLabel', { total: pages.length })
    : t('pageNav.pageLabel', { number: currentPageIndex + 1, total: pages.length })

  return (
    <>
      <div className="flex items-stretch bg-warm-white border-t border-cream-dark">
        <button
          type="button"
          disabled={currentPageIndex === 0}
          onClick={() => onSwitchPage(Math.max(0, currentPageIndex - 1))}
          className="flex items-center justify-center gap-1 flex-1 py-3 text-sm font-medium text-bark-light hover:text-kaydo disabled:opacity-30 disabled:pointer-events-none"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>{t('pageNav.previousPage')}</span>
        </button>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex items-center justify-center gap-1 flex-1 py-3 text-sm font-semibold text-bark hover:text-kaydo border-x border-cream-dark"
        >
          <span>{pageLabel}</span>
          <ChevronDown className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={currentPageIndex >= pages.length - 1}
          onClick={() => onSwitchPage(Math.min(pages.length - 1, currentPageIndex + 1))}
          className="flex items-center justify-center gap-1 flex-1 py-3 text-sm font-medium text-bark-light hover:text-kaydo disabled:opacity-30 disabled:pointer-events-none"
        >
          <span>{t('pageNav.nextPage')}</span>
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {open && (
        <>
          <div className="fixed inset-0 z-40 bg-black/30" onClick={() => setOpen(false)} />
          <div
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="fixed z-50 bg-warm-white shadow-2xl flex flex-col
            left-0 right-0 bottom-0 rounded-t-2xl max-h-[55vh]
            lg:left-1/2 lg:-translate-x-1/2 lg:right-auto lg:bottom-28 lg:w-[420px] lg:rounded-2xl">
            <div className="flex items-center justify-between px-4 pt-3 pb-2 border-b border-cream-dark">
              <h3 id={titleId} className="text-sm font-semibold text-bark">{t('pageNav.pagesHeading')}</h3>
              <button
                type="button"
                onClick={() => { onAddPage(); }}
                className="flex items-center gap-1 text-xs font-medium text-kaydo hover:text-kaydo-dark"
              >
                <Plus className="w-4 h-4" /> {t('pageNav.addPage')}
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 grid grid-cols-3 sm:grid-cols-4 gap-3">
              {pages.map((p, i) => (
                <div key={p.id} className="relative">
                  <button
                    type="button"
                    onClick={() => { onSwitchPage(i); setOpen(false) }}
                    className={`w-full aspect-[4/3] rounded-xl border-2 text-xs font-bold transition-colors flex items-center justify-center ${
                      i === currentPageIndex
                        ? 'border-kaydo bg-kaydo/10 text-kaydo'
                        : 'border-cream-dark bg-cream text-bark hover:border-kaydo'
                    }`}
                  >
                    {i === 0 ? t('pageNav.cover') : t('pageNav.pageThumb', { number: i + 1 })}
                  </button>
                  {pages.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (confirm(t('editor.deletePageConfirm'))) onDeletePage(i)
                      }}
                      aria-label={t('editor.deletePage')}
                      className="absolute -top-2 -right-2 w-6 h-6 bg-white border border-cream-dark rounded-full flex items-center justify-center text-bark-muted hover:text-red-500 shadow"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </>
  )
}
