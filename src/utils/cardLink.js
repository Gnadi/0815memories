/**
 * Props that make a clickable card reachable and openable from the keyboard.
 *
 * The cards of the feed, the recipes and the scrapbooks were a <div onClick>:
 * a keyboard or screen-reader user could tab to their side buttons but never
 * open one (WCAG 2.1.1). The card is now a focusable link that opens on
 * Enter. Enter on a button inside it still belongs to that button.
 *
 * @param {() => void} open
 * @param {string} [label]  the card's name, usually its title
 */
export function cardLinkProps(open, label) {
  return {
    role: 'link',
    tabIndex: 0,
    ...(label ? { 'aria-label': label } : {}),
    onClick: open,
    onKeyDown: (e) => {
      if (e.key !== 'Enter' || e.target !== e.currentTarget) return
      e.preventDefault()
      open()
    },
  }
}

/** The focus ring a card shows when reached from the keyboard. */
export const CARD_FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kaydo focus-visible:ring-offset-2'
