import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Undo2, FileDown, Printer, Share2, Loader2, Check, AlertCircle, ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react'

export default function EditorToolbar({
  onBack,
  title,
  onTitleChange,
  saveStatus,
  onUndo,
  canUndo,
  pages,
  currentPageIndex,
  onAddPage,
  onDeletePage,
  onSwitchPage,
  onExportPDF,
  exporting,
  onPrint,
}) {
  const { t } = useTranslation('scrapbook')
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState(title)

  const commitTitle = () => {
    setEditingTitle(false)
    if (titleDraft.trim()) onTitleChange(titleDraft.trim())
    else setTitleDraft(title)
  }

  return (
    <div className="flex items-center gap-2 px-3 py-2 bg-warm-white border-b border-cream-dark z-20 flex-shrink-0">
      {/* Back */}
      <button
        onClick={onBack}
        className="p-1.5 rounded-lg hover:bg-cream text-bark-muted hover:text-bark transition-colors flex-shrink-0"
        title={t('editor.backToScrapbooks')}
      >
        <ArrowLeft className="w-5 h-5" />
      </button>

      {/* Title */}
      <div className="flex-1 min-w-0">
        {editingTitle ? (
          <input
            autoFocus
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => { if (e.key === 'Enter') commitTitle(); if (e.key === 'Escape') { setEditingTitle(false); setTitleDraft(title) } }}
            className="w-full bg-cream rounded-lg px-2 py-1 text-sm font-semibold text-bark outline-none border border-kaydo"
          />
        ) : (
          <button
            onClick={() => { setTitleDraft(title); setEditingTitle(true) }}
            className="text-sm font-semibold text-bark hover:text-kaydo truncate block max-w-full text-left"
            title={t('editor.renameTooltip')}
          >
            {title}
          </button>
        )}
      </div>

      {/* Page navigation — compact on mobile */}
      <div className="hidden sm:flex items-center gap-1 bg-cream rounded-lg px-1.5 py-1 flex-shrink-0">
        <button
          aria-label={t('common:a11y.previousPage')}
          onClick={() => onSwitchPage(Math.max(0, currentPageIndex - 1))}
          disabled={currentPageIndex === 0}
          className="p-0.5 rounded disabled:opacity-30 hover:bg-cream-dark transition-colors"
        >
          <ChevronLeft className="w-4 h-4 text-bark" />
        </button>
        <span className="text-xs font-medium text-bark min-w-[60px] text-center">
          {currentPageIndex + 1} / {pages.length}
        </span>
        <button
          aria-label={t('common:a11y.nextPage')}
          onClick={() => onSwitchPage(Math.min(pages.length - 1, currentPageIndex + 1))}
          disabled={currentPageIndex === pages.length - 1}
          className="p-0.5 rounded disabled:opacity-30 hover:bg-cream-dark transition-colors"
        >
          <ChevronRight className="w-4 h-4 text-bark" />
        </button>
        <button
          onClick={onAddPage}
          className="p-0.5 ml-0.5 rounded hover:bg-cream-dark transition-colors"
          title={t('editor.addPage')}
        >
          <Plus className="w-4 h-4 text-kaydo" />
        </button>
        {pages.length > 1 && (
          <button
            onClick={() => {
              if (confirm(t('editor.deletePageConfirm'))) onDeletePage(currentPageIndex)
            }}
            className="p-0.5 rounded hover:bg-red-50 text-bark-muted hover:text-red-500 transition-colors"
            title={t('editor.deletePage')}
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Save status — a failed save shows on every screen size, as it is
          the one state that asks for something to be done. */}
      {saveStatus === 'error' ? (
        <div className="flex-shrink-0 flex items-center gap-1 text-xs text-red-600" role="status" title={t('editor.saveFailed')}>
          <AlertCircle className="w-3.5 h-3.5" />
          <span className="hidden md:inline">{t('editor.saveFailed')}</span>
        </div>
      ) : (
        <div className="flex-shrink-0 hidden sm:flex items-center gap-1 text-xs text-bark-muted">
          {saveStatus === 'saving' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {saveStatus === 'saved' && <Check className="w-3.5 h-3.5 text-green-500" />}
          <span className="hidden md:inline">
            {saveStatus === 'saving' ? t('editor.saving') : saveStatus === 'saved' ? t('editor.saved') : ''}
          </span>
        </div>
      )}

      {/* Undo */}
      <button
        onClick={onUndo}
        disabled={!canUndo}
        className="p-1.5 rounded-lg hover:bg-cream text-bark-muted hover:text-bark transition-colors disabled:opacity-30 flex-shrink-0"
        title={t('editor.undo')}
      >
        <Undo2 className="w-4 h-4" />
      </button>

      {/* Export PDF */}
      <button
        onClick={onExportPDF}
        disabled={exporting}
        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-cream hover:bg-cream-dark text-bark text-xs font-medium transition-colors flex-shrink-0"
        title={t('editor.exportPdf')}
      >
        {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
        <span className="hidden sm:inline">{t('editor.pdf')}</span>
      </button>

      {/* Order a printed copy — only when this deployment is set up for it */}
      {onPrint && (
        <button
          onClick={onPrint}
          disabled={exporting}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-kaydo/10 hover:bg-kaydo/20 text-kaydo text-xs font-medium transition-colors flex-shrink-0"
          title={t('print.openTooltip')}
        >
          <Printer className="w-4 h-4" />
          <span className="hidden sm:inline">{t('print.open')}</span>
        </button>
      )}

      {/* Share */}
      <button
        onClick={() => {
          navigator.clipboard?.writeText(window.location.href)
            .then(() => alert(t('editor.linkCopied')))
            .catch(() => {})
        }}
        className="p-1.5 rounded-lg hover:bg-cream text-bark-muted hover:text-bark transition-colors flex-shrink-0"
        title={t('editor.copyShareLink')}
      >
        <Share2 className="w-4 h-4" />
      </button>
    </div>
  )
}
