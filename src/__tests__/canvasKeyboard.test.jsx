/**
 * The scrapbook canvas by keyboard — src/components/scrapbook/canvasKeyboard.js.
 * Moving, turning, resizing and deleting were pointer gestures only.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import '../i18n'
import { canvasKeyEdit } from '../components/scrapbook/canvasKeyboard'
import ScrapbookCanvas from '../components/scrapbook/ScrapbookCanvas'

vi.mock('../components/media/EncryptedImage', () => ({ default: () => null }))
vi.mock('../components/media/useDecryptedMedia', () => ({ default: () => ({ decryptedUrl: null }) }))

const el = { x: 100, y: 50, width: 200, height: 100, rotation: 0 }
const all = { move: true, edit: true }
const key = (k, shiftKey = false) => ({ key: k, shiftKey })

describe('canvasKeyEdit', () => {
  it('moves by a point, by ten with Shift', () => {
    expect(canvasKeyEdit(key('ArrowRight'), el, all)).toEqual({ x: 101, y: 50 })
    expect(canvasKeyEdit(key('ArrowUp', true), el, all)).toEqual({ x: 100, y: 40 })
  })

  it('does not move what may not be dragged', () => {
    expect(canvasKeyEdit(key('ArrowLeft'), el, { move: false, edit: true })).toBeNull()
  })

  it('turns by 15 degrees, by one with Shift', () => {
    expect(canvasKeyEdit(key(']'), el, all)).toEqual({ rotation: 15 })
    expect(canvasKeyEdit(key('[', true), { ...el, rotation: 10 }, all)).toEqual({ rotation: 9 })
  })

  it('resizes around the centre and stops at the minimum size', () => {
    expect(canvasKeyEdit(key('+'), el, all)).toEqual({ width: 220, height: 110, x: 90, y: 45 })
    expect(canvasKeyEdit(key('-'), { ...el, width: 62, height: 41 }, all)).toEqual({ width: 60, height: 40, x: 101, y: 50.5 })
  })

  it('deletes with Delete or Backspace', () => {
    expect(canvasKeyEdit(key('Delete'), el, all)).toBe('delete')
    expect(canvasKeyEdit(key('Backspace'), el, all)).toBe('delete')
  })

  it('leaves an element without handles alone, and ignores other keys', () => {
    const moveOnly = { move: true, edit: false }
    expect(canvasKeyEdit(key('Delete'), el, moveOnly)).toBeNull()
    expect(canvasKeyEdit(key(']'), el, moveOnly)).toBeNull()
    expect(canvasKeyEdit(key('a'), el, all)).toBeNull()
  })
})

describe('the canvas element by keyboard', () => {
  beforeAll(() => {
    globalThis.ResizeObserver ??= class {
      observe() {}
      disconnect() {}
    }
  })

  const page = {
    id: 'p1',
    customizable: true,
    elements: [{ id: 't1', type: 'text', text: 'Summer', x: 40, y: 30, width: 200, height: 60, zIndex: 1 }],
  }
  const mount = (selectedId) => {
    const handlers = { onSelectElement: vi.fn(), onUpdateElement: vi.fn(), onDeleteElement: vi.fn() }
    render(<ScrapbookCanvas page={page} selectedId={selectedId} {...handlers} />)
    return { ...handlers, element: screen.getByRole('button', { name: 'Text' }) }
  }

  it('is selected with Enter', () => {
    const { element, onSelectElement } = mount(null)
    expect(element).toHaveAttribute('tabindex', '0')
    fireEvent.keyDown(element, { key: 'Enter' })
    expect(onSelectElement).toHaveBeenCalledWith('t1')
  })

  it('once selected, moves with the arrow keys and goes with Delete', () => {
    const { element, onUpdateElement, onDeleteElement } = mount('t1')
    fireEvent.keyDown(element, { key: 'ArrowDown', shiftKey: true })
    expect(onUpdateElement).toHaveBeenCalledWith('t1', { x: 40, y: 40 })
    fireEvent.keyDown(element, { key: 'Delete' })
    expect(onDeleteElement).toHaveBeenCalledWith('t1')
  })

  it('removes and raises on a click, so Enter on the handle works too', () => {
    const { onUpdateElement, onDeleteElement } = mount('t1')
    fireEvent.click(screen.getByRole('button', { name: 'Bring to front' }))
    expect(onUpdateElement).toHaveBeenCalledWith('t1', { zIndex: expect.any(Number) })
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(onDeleteElement).toHaveBeenCalledWith('t1')
  })
})
