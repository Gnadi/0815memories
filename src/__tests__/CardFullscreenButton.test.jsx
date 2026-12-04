/* The feed cards' fullscreen button opens the lightbox in place. The card
   around it is a link to the memory, and a feed card is transformed, so the
   lightbox must neither let its clicks through to the card nor be laid out
   inside it. */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { useState } from 'react'
import { render, cleanup, fireEvent, screen, waitFor, act } from '@testing-library/react'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key) => key }) }))
vi.mock('../components/media/CrossfadeImage', () => ({
  default: ({ src, thumbSrc }) => <img data-lightbox="" data-src={src} data-thumb={thumbSrc ?? ''} alt="" />,
}))

import CardFullscreenButton from '../components/home/CardFullscreenButton'

const IMAGES = ['https://cdn/a.enc', 'https://cdn/b.enc']
const THUMBS = ['https://cdn/a-t.enc', 'https://cdn/b-t.enc']

function Card({ onOpenMemory, startAt = 0 }) {
  const [index, setIndex] = useState(startAt)
  return (
    <div onClick={onOpenMemory} style={{ transform: 'rotate(-1deg)' }} data-testid="card">
      <span data-testid="card-index">{index}</span>
      <CardFullscreenButton
        memory={{ images: IMAGES, thumbs: THUMBS }}
        images={IMAGES}
        index={index}
        setIndex={setIndex}
        className=""
      />
    </div>
  )
}

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '')
})

const lightbox = () => document.querySelector('[data-lightbox]')

describe('the fullscreen button on a feed card', () => {
  it('opens the lightbox on the photo the card shows, without opening the memory', () => {
    const onOpenMemory = vi.fn()
    render(<Card onOpenMemory={onOpenMemory} startAt={1} />)

    fireEvent.click(screen.getByRole('button', { name: 'card.viewFullscreen' }))

    expect(lightbox().getAttribute('data-src')).toBe(IMAGES[1])
    expect(lightbox().getAttribute('data-thumb')).toBe(THUMBS[1])
    expect(onOpenMemory).not.toHaveBeenCalled()
  })

  it('renders the lightbox outside the transformed card', () => {
    render(<Card onOpenMemory={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'card.viewFullscreen' }))

    expect(screen.getByTestId('card').contains(lightbox())).toBe(false)
  })

  it('closes without opening the memory, leaving the card on the photo last seen', async () => {
    const onOpenMemory = vi.fn()
    render(<Card onOpenMemory={onOpenMemory} />)
    fireEvent.click(screen.getByRole('button', { name: 'card.viewFullscreen' }))

    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(lightbox().getAttribute('data-src')).toBe(IMAGES[1])

    fireEvent.click(screen.getByRole('dialog'))
    await waitFor(() => expect(lightbox()).toBeNull())
    expect(onOpenMemory).not.toHaveBeenCalled()
    expect(screen.getByTestId('card-index').textContent).toBe('1')
  })

  it('closes on Escape', async () => {
    render(<Card onOpenMemory={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'card.viewFullscreen' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(lightbox()).toBeNull())
  })

  // With no history entry of its own, back from the feed left the app, and
  // in the installed PWA closed it.
  it('closes on the browser back button, staying on the page', async () => {
    const onOpenMemory = vi.fn()
    render(<Card onOpenMemory={onOpenMemory} />)
    fireEvent.click(screen.getByRole('button', { name: 'card.viewFullscreen' }))
    expect(window.history.state?.kaydoOverlay).toBe(true)

    act(() => window.history.back())

    await waitFor(() => expect(lightbox()).toBeNull())
    expect(onOpenMemory).not.toHaveBeenCalled()
  })

  it('takes its history entry back out when closed with the button', async () => {
    render(<Card onOpenMemory={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'card.viewFullscreen' }))
    expect(window.history.state?.kaydoOverlay).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'hero.closeFullscreen' }))

    await waitFor(() => expect(lightbox()).toBeNull())
    expect(window.history.state?.kaydoOverlay).toBeFalsy()
  })
})
