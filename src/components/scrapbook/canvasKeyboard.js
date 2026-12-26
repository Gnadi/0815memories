/**
 * What a key does to the selected element on the scrapbook canvas. Moving,
 * turning and resizing were pointer gestures only, so a page could not be
 * laid out without a mouse or a finger (WCAG 2.1.1).
 *
 * Returns a patch for the element, 'delete', or null when the key does
 * nothing here. `can` says what the element allows at the moment, the same
 * flags that decide whether it can be dragged and shows its handles.
 */
export const MIN_WIDTH = 60
export const MIN_HEIGHT = 40

export function canvasKeyEdit({ key, shiftKey }, element, can) {
  const { x, y, width, height, rotation = 0 } = element
  const step = shiftKey ? 10 : 1
  const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
  if (moves[key]) {
    if (!can.move) return null
    const [dx, dy] = moves[key]
    return { x: x + dx, y: y + dy }
  }
  if (!can.edit) return null
  if (key === 'Delete' || key === 'Backspace') return 'delete'
  if (key === '[' || key === ']') {
    const turn = (shiftKey ? 1 : 15) * (key === '[' ? -1 : 1)
    return { rotation: rotation + turn }
  }
  if (key === '+' || key === '=' || key === '-') {
    // Around the centre, as far as the minimum size lets it shrink.
    const factor = key === '-' ? 1 / 1.1 : 1.1
    const newW = Math.max(MIN_WIDTH, Math.round(width * factor))
    const newH = Math.max(MIN_HEIGHT, Math.round(height * factor))
    return { width: newW, height: newH, x: x - (newW - width) / 2, y: y - (newH - height) / 2 }
  }
  return null
}
