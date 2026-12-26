import { useEffect, useRef } from 'react'

const FOCUSABLE = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled])', 'select:not([disabled])',
  'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])',
].join(',')

// The dialogs open now, innermost last. Only that one answers Tab and Escape:
// a dialog opened from another (a print order from the scrapbook editor) must
// not close both at once, or have two traps pull focus back and forth.
const open = []

/**
 * Keeps keyboard focus inside a modal dialog while it is open, and hands it
 * back once the dialog closes: to `returnRef` when given, otherwise to
 * whatever had it before. Pass `returnRef` when a field in the dialog has
 * autoFocus — React focuses it before this hook runs, so "whatever had it
 * before" would be that field. With `onEscape`, Escape calls it; leave it out
 * while the dialog must not be closed (an order being sent).
 *
 * Without it, Tab walked out of the dialog into the page behind the backdrop,
 * and closing it left focus on the body, so a keyboard user started over at
 * the top of the page. Focus moves into the dialog only if nothing inside it
 * took it already (an autoFocus field does).
 *
 * With `focusDialog`, focus moves to the dialog element itself (give it
 * tabIndex={-1}) rather than its first control. The story viewers need that:
 * they pause on Space, and with focus on their close button the same Space
 * pressed the button and closed the story.
 */
export default function useDialogFocus(ref, isOpen, returnRef, { onEscape, focusDialog = false } = {}) {
  // Read when Escape is pressed, so a new function each render neither
  // re-runs the effect (which would hand focus back and take it again) nor goes stale.
  const escapeRef = useRef(onEscape)
  useEffect(() => { escapeRef.current = onEscape })

  useEffect(() => {
    if (!isOpen || !ref.current) return
    const dialog = ref.current
    const previous = returnRef?.current || document.activeElement
    // A child's effects run before its parent's, so a dialog rendered inside
    // another in the same commit arrives first; it still belongs on top.
    const inside = open.findIndex((other) => dialog.contains(other))
    if (inside === -1) open.push(dialog)
    else open.splice(inside, 0, dialog)

    const focusables = () => [...dialog.querySelectorAll(FOCUSABLE)]
      .filter((el) => !el.closest('[inert]'))
    if (!dialog.contains(document.activeElement)) (focusDialog ? dialog : focusables()[0])?.focus()

    const onKeyDown = (e) => {
      if (open[open.length - 1] !== dialog) return
      if (e.key === 'Escape') {
        if (!escapeRef.current) return
        e.preventDefault()
        escapeRef.current()
        return
      }
      if (e.key !== 'Tab') return
      const items = focusables()
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      if (e.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      open.splice(open.lastIndexOf(dialog), 1)
      if (previous && typeof previous.focus === 'function' && previous.isConnected) previous.focus()
    }
  }, [ref, isOpen, returnRef, focusDialog])
}
