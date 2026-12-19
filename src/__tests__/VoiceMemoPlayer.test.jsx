import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

// Hands the test a stand-in audio element, as the real one does once its
// decrypted file is ready.
const audio = { duration: 60, currentTime: 10, play: vi.fn(), pause: vi.fn(), addEventListener() {}, removeEventListener() {} }
vi.mock('../components/media/EncryptedAudio', () => ({
  default: ({ audioRef }) => {
    audioRef.current = audio
    return null
  },
}))

const { SingleMemoPlayer } = await import('../components/memory/VoiceMemoPlayer')

describe('SingleMemoPlayer', () => {
  // The seek bar answered to a mouse click only.
  it('names its controls and seeks from the keyboard', () => {
    render(<SingleMemoPlayer memo={{ url: 'memo.enc', title: 'Bedtime song', duration: 60 }} />)

    fireEvent.click(screen.getByRole('button', { name: 'Play voice memo' }))
    const slider = screen.getByRole('slider', { name: 'Bedtime song' })

    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    expect(audio.currentTime).toBe(15)
    fireEvent.keyDown(slider, { key: 'Home' })
    expect(audio.currentTime).toBe(0)
    fireEvent.keyDown(slider, { key: 'End' })
    expect(audio.currentTime).toBe(60)
  })
})
