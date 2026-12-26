/* Buttons that show only an icon need a name, or a screen reader announces
   each of them as just "button". The lightbox stands in for the rest: its
   arrows are named, and the dots beside them, too small to tap and doing
   what the arrows do, stay out of the way. */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import i18n from '../i18n'
import PhotoLightbox from '../components/memory/PhotoLightbox'

vi.mock('../components/media/CrossfadeImage', () => ({ default: () => null }))

afterEach(cleanup)

describe('icon buttons', () => {
  it('name the lightbox arrows and hide its dots', () => {
    render(<PhotoLightbox images={['a', 'b', 'c']} index={0} setIndex={() => {}} onClose={() => {}} />)

    expect(screen.getByRole('button', { name: 'Previous photo' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Next photo' })).toBeTruthy()
    for (const button of screen.getAllByRole('button')) {
      expect(button.getAttribute('aria-label') || button.textContent.trim()).toBeTruthy()
    }
    const dots = document.querySelectorAll('button[aria-hidden="true"]')
    expect(dots).toHaveLength(3)
    for (const dot of dots) expect(dot.tabIndex).toBe(-1)
  })

  it('name them in the reader\'s language', async () => {
    await i18n.changeLanguage('de')
    try {
      render(<PhotoLightbox images={['a', 'b']} index={0} setIndex={() => {}} onClose={() => {}} />)
      expect(screen.getByRole('button', { name: 'Nächstes Foto' })).toBeTruthy()
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})
