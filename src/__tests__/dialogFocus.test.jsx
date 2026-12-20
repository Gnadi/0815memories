/* Overlays as modal dialogs: focus stays inside, Escape closes, focus goes
   back to where it came from — and with one dialog opened from another, only
   the one on top answers. */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { useRef, useState } from 'react'
import '../i18n'
import useDialogFocus from '../hooks/useDialogFocus'
import NewChapterModal from '../components/ouryear/NewChapterModal'

afterEach(cleanup)

function Dialog({ name, onEscape, children }) {
  const ref = useRef(null)
  useDialogFocus(ref, true, undefined, { onEscape })
  return (
    <div ref={ref} role="dialog" aria-label={name}>
      <button type="button">{name} first</button>
      <button type="button">{name} last</button>
      {children}
    </div>
  )
}

function Page({ onEscape, inner }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open</button>
      {open && (
        <Dialog name="outer" onEscape={() => { onEscape?.(); setOpen(false) }}>
          {inner}
        </Dialog>
      )}
    </>
  )
}

describe('useDialogFocus', () => {
  it('moves focus in, keeps Tab inside and gives focus back on Escape', () => {
    render(<Page />)
    const opener = screen.getByRole('button', { name: 'Open' })
    opener.focus()
    fireEvent.click(opener)

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'outer first' }))
    screen.getByRole('button', { name: 'outer last' }).focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'outer first' }))
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'outer last' }))

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('lets only the innermost dialog answer Escape', () => {
    const outer = vi.fn()
    const inner = vi.fn()
    render(<Page onEscape={outer} inner={<Dialog name="inner" onEscape={inner} />} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(inner).toHaveBeenCalledTimes(1)
    expect(outer).not.toHaveBeenCalled()
  })

  it('keeps the dialog beneath a self-closing viewer from closing as well', () => {
    // A viewer (the photo lightbox) handles Escape itself and passes no onEscape.
    const outer = vi.fn()
    render(<Page onEscape={outer} inner={<Dialog name="viewer" />} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(outer).not.toHaveBeenCalled()
  })

  it('ignores Escape while the dialog gives no way to close it', () => {
    render(<Dialog name="busy" />)
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(screen.getByRole('dialog')).toBeTruthy()
  })
})

describe('an overlay built on it', () => {
  it('is a labelled modal dialog that Escape closes', () => {
    const onClose = vi.fn()
    render(<NewChapterModal ritual={null} chapters={[]} onClose={onClose} onCreate={vi.fn()} />)

    const dialog = screen.getByRole('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    const title = document.getElementById(dialog.getAttribute('aria-labelledby'))
    expect(title?.textContent).toBeTruthy()
    expect(dialog.contains(document.activeElement)).toBe(true)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
