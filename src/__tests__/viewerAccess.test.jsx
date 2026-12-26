/* The sidebar offered viewers four items — Scrapbooks, Recipes, Kids' Journals,
   Black Box — that firestore.rules gates on isFamilyAdmin. Clicking any of them
   mounted a listener the rules deny; /scrapbook did not even redirect, so it just
   sat there empty. Settings was the same defect one page further along: it
   bounced viewers itself, while the sidebar kept advertising it. It is now
   open to viewers for their own device's settings.

   The `adminOnly` mechanism already existed and was already applied to three
   items. These tests pin it to what the rules actually say, so the two cannot
   drift apart again. */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { readFileSync } from 'node:fs'

const auth = { isAdmin: true, isAuthenticated: true, loading: false, keyLoading: false, familyId: 'fam1' }
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('../components/KaydoLogo', () => ({ default: () => null }))
vi.mock('../components/LanguageSwitcher', () => ({ default: () => null }))

import Sidebar from '../components/layout/Sidebar'
import ProtectedRoute from '../components/layout/ProtectedRoute'

function renderSidebar() {
  return render(<MemoryRouter><Sidebar /></MemoryRouter>)
}

beforeEach(() => {
  cleanup()
  Object.assign(auth, {
    isAdmin: true, isViewer: false, isAuthenticated: true, loading: false, keyLoading: false, familyId: 'fam1',
  })
})

describe('the sidebar a viewer is shown', () => {
  // Labels come from the real locale file, so a rename cannot quietly pass.
  const en = JSON.parse(readFileSync('src/locales/en/common.json', 'utf8'))
  const label = (key) => key.split('.').reduce((o, k) => o[k], en)

  const ADMIN_ONLY = [
    'nav.scrapbooks', 'nav.collages', 'nav.highlights',
    'nav.kidJournals', 'nav.ourYear',
  ]
  // Recipes: a viewer reads the ones an admin has shared (firestore.rules).
  // The Vault: a viewer reads the capsules that have opened.
  // Settings: a viewer's own language, text size and notifications.
  const EVERYONE = ['nav.home', 'nav.timeline', 'nav.recipes', 'nav.blackBox', 'nav.settings']

  it('offers an admin everything', () => {
    auth.isAdmin = true
    renderSidebar()
    for (const key of [...EVERYONE, ...ADMIN_ONLY]) {
      expect(screen.getByText(label(key))).toBeInTheDocument()
    }
  })

  it('offers a viewer nothing it cannot serve', () => {
    auth.isAdmin = false
    renderSidebar()
    for (const key of ADMIN_ONLY) {
      expect(screen.queryByText(label(key))).not.toBeInTheDocument()
    }
  })

  it('still offers a viewer the pages backed by readable collections', () => {
    auth.isAdmin = false
    renderSidebar()
    // memories and moments are world-readable, so these genuinely work.
    for (const key of EVERYONE) {
      expect(screen.getByText(label(key))).toBeInTheDocument()
    }
  })

  it('keeps the post-memory button for admins only', () => {
    auth.isAdmin = false
    renderSidebar()
    expect(screen.queryByText(label('buttons.postMemory'))).not.toBeInTheDocument()
  })
})

describe('ProtectedRoute adminOnly', () => {
  const Page = () => <div>the page</div>

  it('lets an admin through', () => {
    auth.isAdmin = true
    render(
      <MemoryRouter>
        <ProtectedRoute adminOnly><Page /></ProtectedRoute>
      </MemoryRouter>,
    )
    expect(screen.getByText('the page')).toBeInTheDocument()
  })

  it('turns a viewer away, so a URL is no way around the sidebar', () => {
    auth.isAdmin = false
    render(
      <MemoryRouter>
        <ProtectedRoute adminOnly><Page /></ProtectedRoute>
      </MemoryRouter>,
    )
    expect(screen.queryByText('the page')).not.toBeInTheDocument()
  })

  it('still lets a viewer onto an ordinary protected page', () => {
    auth.isAdmin = false
    render(
      <MemoryRouter>
        <ProtectedRoute><Page /></ProtectedRoute>
      </MemoryRouter>,
    )
    expect(screen.getByText('the page')).toBeInTheDocument()
  })

  it('sends an unauthenticated visitor away regardless', () => {
    auth.isAuthenticated = false
    render(
      <MemoryRouter>
        <ProtectedRoute><Page /></ProtectedRoute>
      </MemoryRouter>,
    )
    expect(screen.queryByText('the page')).not.toBeInTheDocument()
  })

  it('waits rather than deciding while the encryption key is still loading', () => {
    auth.keyLoading = true
    render(
      <MemoryRouter>
        <ProtectedRoute adminOnly><Page /></ProtectedRoute>
      </MemoryRouter>,
    )
    // Neither rendered nor redirected — the unlock screen, saying so.
    expect(screen.queryByText('the page')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('One moment, opening the door…')
  })
})

describe('the route table agrees with the rules', () => {
  const app = readFileSync('src/App.jsx', 'utf8')
  const rules = readFileSync('firestore.rules', 'utf8')

  // Every collection whose read rule requires isFamilyAdmin, and the route
  // prefixes backed by it.
  const ADMIN_COLLECTIONS = {
    scrapbooks: ['scrapbook'],
    journals: ['journal'],
    collages: ['collages', 'collage/:id'],
    highlights: ['highlights', 'highlight/:id'],
  }

  it('gates every route whose collection the rules gate', () => {
    for (const [collectionName, paths] of Object.entries(ADMIN_COLLECTIONS)) {
      const block = rules.slice(rules.indexOf(`match /${collectionName}/`))
      const readRule = block.slice(0, block.indexOf('allow create'))
      expect(readRule).toContain('isFamilyAdmin')

      for (const path of paths) {
        // Anything under this prefix must use protectAdmin, never plain protect.
        // Every regex metacharacter is escaped, backslash included, so a prefix
        // added later cannot change what the pattern matches.
        const escaped = path.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
        const plain = new RegExp(`path: '${escaped}[^']*', element: protect\\(`)
        expect(app).not.toMatch(plain)
      }
    }
  })

  // A viewer reads the recipes an admin has shared and writes none, so the
  // pages that read are open to them and the two that write are not.
  it('opens the recipe pages to viewers exactly as far as the rules do', () => {
    const block = rules.slice(rules.indexOf('match /recipes/'))
    const readRule = block.slice(0, block.indexOf('allow create'))
    expect(readRule).toMatch(/isFamilyViewer\(resource\.data\.familyId\) && resource\.data\.viewerVisible == true/)
    const writeRules = block.slice(block.indexOf('allow create'), block.indexOf('\n    }\n'))
    expect(writeRules).not.toContain('isFamilyViewer')

    for (const path of ['recipes', 'recipes/:id', 'recipes/:rootId/version/:versionId']) {
      expect(app).toContain(`path: '${path}', element: protect(`)
    }
    for (const path of ['recipes/new', 'recipes/:id/fork', 'recipes/:id/edit']) {
      expect(app).toContain(`path: '${path}', element: protectAdmin(`)
    }
  })

  // A viewer reads a capsule once it has opened, and seals or edits none.
  it('opens the Vault to viewers exactly as far as the rules do', () => {
    const block = rules.slice(rules.indexOf('match /blackbox/'))
    const readRule = block.slice(0, block.indexOf('allow create'))
    expect(readRule).toMatch(/isFamilyViewer\(resource\.data\.familyId\)\s*&& resource\.data\.unlockDate <= request\.time/)
    const writeRules = block.slice(block.indexOf('allow create'), block.indexOf('\n    }\n'))
    expect(writeRules).not.toContain('isFamilyViewer')
    expect(writeRules).not.toContain('isFamilyMember')

    expect(app).toContain("path: 'blackbox', element: protect(")
    expect(app).toContain("path: 'blackbox/new', element: protectAdmin(")
  })

  it('leaves the pages a viewer can genuinely use ungated', () => {
    for (const path of ['home', 'timeline', 'moments', 'settings']) {
      expect(app).toContain(`path: '${path}', element: protect(`)
    }
  })
})

// An admin account that no family lists — a signup that stopped before the
// email address was confirmed, or an admin another admin removed — finishes on
// /signup instead of opening an app with no family behind it.
describe('ProtectedRoute for an account without a family', () => {
  const renderAt = () => render(
    <MemoryRouter initialEntries={['/home']}>
      <Routes>
        <Route path="/home" element={<ProtectedRoute><div>the app</div></ProtectedRoute>} />
        <Route path="/signup" element={<div>finish signing up</div>} />
      </Routes>
    </MemoryRouter>,
  )

  it('sends it to /signup', () => {
    auth.familyId = null
    renderAt()
    expect(screen.getByText('finish signing up')).toBeInTheDocument()
    expect(screen.queryByText('the app')).not.toBeInTheDocument()
  })

  it('lets a member of a family in', () => {
    renderAt()
    expect(screen.getByText('the app')).toBeInTheDocument()
  })
})
