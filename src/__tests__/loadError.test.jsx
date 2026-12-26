/* A list that could not be loaded says so, instead of showing what a new
   family sees: "No memories yet" to an admin who had just been removed, or to
   anyone offline on a first start, read as everything being gone. */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'

const logout = vi.fn()
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ logout }) }))
vi.mock('../hooks/useMediaQuery', () => ({ default: () => false }))
vi.mock('../components/home/MemoryCard', () => ({ default: ({ memory }) => <div>{memory.title}</div> }))

import LoadError from '../components/LoadError'
import MemoryFeed from '../components/home/MemoryFeed'

beforeEach(() => {
  cleanup()
  logout.mockReset()
})

describe('LoadError', () => {
  it('leads back to signing in when the rules refused the list', () => {
    render(<LoadError error={{ code: 'permission-denied' }} />)
    expect(screen.getByRole('alert')).toHaveTextContent('You have no access to this right now')
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }))
    expect(logout).toHaveBeenCalled()
  })

  it('offers to try again after any other failure, and says nothing was deleted', () => {
    render(<LoadError error={{ code: 'unavailable' }} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Nothing has been deleted')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})

describe('MemoryFeed', () => {
  it('shows the failure, not the empty state, when the feed could not be loaded', () => {
    render(<MemoryFeed memories={[]} error={{ code: 'unavailable' }} />)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.queryByText('No memories yet.')).not.toBeInTheDocument()
  })

  it('keeps the memories it has when a later update fails', () => {
    render(<MemoryFeed memories={[{ id: 'm1', title: 'Beach day' }]} error={{ code: 'unavailable' }} />)
    expect(screen.getByText('Beach day')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
