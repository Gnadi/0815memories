/* eslint-disable react-refresh/only-export-components --
   This module is the route-config entry for vite-react-ssg: it exports the
   `routes` table alongside the layout components it references, so the
   fast-refresh "components-only export" rule does not apply here. */
import { lazy, Suspense, useState, useEffect } from 'react'
import { Analytics } from '@vercel/analytics/react'
import { SpeedInsights } from '@vercel/speed-insights/react'
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { I18nextProvider, useTranslation } from 'react-i18next'
import i18n, { ensureAppTranslations, isRtl, LANDING_PATHS, shownLanguage } from './i18n'
import { AuthProvider } from './context/AuthContext'
import { useAuth } from './context/AuthContext'
import ProtectedRoute from './components/layout/ProtectedRoute'
import PWAInstallPrompt from './components/PWAInstallPrompt'
import RouteErrorScreen from './components/RouteErrorScreen'

import { getSubdomainSlug } from './utils/familySlug'
import { filterAnalyticsEvent } from './utils/analyticsFilter'
import { BIRTH_SKY_PATHS, FEATURE_PAGES } from './seoRoutes'
import { hasStoredSession, readLastFamily } from './utils/authStorage'
import { isInstalledApp } from './utils/platform'
import { uncoverPage } from './utils/prehydrationCover'
import { demoTarget, enterDemo, exitDemo } from './demo/demoMode'

// Eagerly loaded — the pre-rendered landing page, served on first visit
import LandingPage from './pages/LandingPage'

// Every page below needs translation namespaces that are not in the startup
// bundle. Waiting for them here — inside the boundary React already suspends
// on — means a page never paints with raw translation keys, which is what a
// load-from-inside-a-hook approach would do (useSuspense is off for SSG).
const lazyPage = (loader) =>
  lazy(async () => {
    const [module] = await Promise.all([loader(), ensureAppTranslations()])
    return module
  })

// Signing in, signing up and redeeming an invite all talk to Firebase, which
// the landing page does not load (context/AuthContext.jsx). They need only the
// translations that are in the startup bundle, so these are plain lazy pages.
const LoginPage = lazy(() => import('./pages/LoginPage'))
const SignupPage = lazy(() => import('./pages/SignupPage'))
// Brings its own translations (the `features` namespace), so it does not wait
// for the signed-in app's.
const FeaturePage = lazy(() => import('./pages/FeaturePage'))
const InviteRedeemPage = lazy(() => import('./pages/InviteRedeemPage'))
const AppNotifications = lazy(() => import('./components/AppNotifications'))
// The bar is for admins only, and brings the scrapbook layout presets with it.
const AdminMobileBottomNav = lazy(() => import('./components/layout/AdminMobileBottomNav'))
// Encrypts moments from before their text was encrypted; admins only as well.
const MomentTextEncryption = lazy(() => import('./components/admin/MomentTextEncryption'))

// Lazy loaded — protected pages, only needed after authentication
const LegalPage = lazyPage(() => import('./pages/LegalPage'))
const HomePage = lazyPage(() => import('./pages/HomePage'))
const MemoryDetailPage = lazyPage(() => import('./pages/MemoryDetailPage'))
const MomentsAllPage = lazyPage(() => import('./pages/MomentsAllPage'))
const BestOfPage = lazyPage(() => import('./pages/BestOfPage'))
const AdventPage = lazyPage(() => import('./pages/AdventPage'))
const SettingsPage = lazyPage(() => import('./pages/SettingsPage'))
const LoginDesignerPage = lazyPage(() => import('./pages/LoginDesignerPage'))
const WelcomePage = lazyPage(() => import('./pages/WelcomePage'))
const KidsJournalPage = lazyPage(() => import('./pages/KidsJournalPage'))
const JournalArchivePage = lazyPage(() => import('./pages/JournalArchivePage'))
const BirthSkyPage = lazyPage(() => import('./pages/BirthSkyPage'))
// The birth sky for visitors without an account, linked from the landing page.
// Brings its own translations (the `sky` namespace) like FeaturePage, so a
// search visitor does not wait for the signed-in app's. Where a family takes
// over the poster made there is a signed-in page like any other.
const PublicBirthSkyPage = lazy(() => import('./pages/PublicBirthSkyPage'))
const BirthSkyContinuePage = lazyPage(() => import('./pages/BirthSkyContinuePage'))
const BirthSkyPosterPage = lazyPage(() => import('./pages/BirthSkyPosterPage'))
const JournalEntryPage = lazyPage(() => import('./pages/JournalEntryPage'))
const JournalDetailPage = lazyPage(() => import('./pages/JournalDetailPage'))
const BlackBoxPage = lazyPage(() => import('./pages/BlackBoxPage'))
const CreateBlackBoxPage = lazyPage(() => import('./pages/CreateBlackBoxPage'))
const RecipesPage = lazyPage(() => import('./pages/RecipesPage'))
const RecipeJourneyPage = lazyPage(() => import('./pages/RecipeJourneyPage'))
const RecipeVersionDetailPage = lazyPage(() => import('./pages/RecipeVersionDetailPage'))
const CreateRecipePage = lazyPage(() => import('./pages/CreateRecipePage'))
const ScrapbooksPage = lazyPage(() => import('./pages/ScrapbooksPage'))
const ScrapbookEditorPage = lazyPage(() => import('./pages/ScrapbookEditorPage'))
const SmartTimelinePage = lazyPage(() => import('./pages/SmartTimelinePage'))
const CollagesPage = lazyPage(() => import('./pages/CollagesPage'))
const HighlightsPage = lazyPage(() => import('./pages/HighlightsPage'))
const CollageEditorPage = lazyPage(() => import('./pages/CollageEditorPage'))
const HighlightEditorPage = lazyPage(() => import('./pages/HighlightEditorPage'))
const OurYearPage = lazyPage(() => import('./pages/OurYearPage'))
const OurYearSetupPage = lazyPage(() => import('./pages/OurYearSetupPage'))
const OurYearChapterPage = lazyPage(() => import('./pages/OurYearChapterPage'))
// Part of the demo, so loaded only in a demo tab.
const DemoBanner = lazyPage(() => import('./demo/DemoBanner'))

// What "/" resolves to — and "/de", the landing page in German (lng) — in
// priority order:
//
//   1. A signed-in visitor goes straight to /home. "/" is where every return
//      visit starts — a bookmark, a tapped app icon, the PWA's start_url — and
//      showing the marketing page to someone who is already in their family
//      reads as having been logged out, even though the session is intact.
//   2. On a family subdomain (e.g. the-millers.kaydo.app), or in the installed
//      app on a device that remembers its family, /login.
//   3. Otherwise the marketing landing page.
//
// Everything runs in an effect (post-mount) so the server pre-render and the
// client's first render both produce <LandingPage /> — avoiding a hydration
// mismatch on the static "/" output, which is built for the apex. The static
// HTML *is* the landing page, so it would still paint for the moment before
// hydration; index.html covers it with a cream shell for exactly that window
// (the .kaydo-restoring class, cleared below once this route has decided).
// Point 2 above. The installed app is opened from the home screen by someone
// who already belongs somewhere; signed out, the marketing page read to them
// as having lost their family. In a browser tab kaydo.app stays the landing
// page. index.html covers the landing page for the same visitors.
function opensOnLogin() {
  return !!getSubdomainSlug() || (isInstalledApp() && !!readLastFamily())
}

export function RootRoute({ lng }) {
  const navigate = useNavigate()
  const { isAuthenticated, loading, isDemo } = useAuth()
  // 'unknown'   — pre-hydration, storage not read yet (renders the landing page,
  //               matching the pre-rendered HTML byte for byte)
  // 'restoring' — a session is stored; hold a blank shell until auth confirms it
  // 'public'    — no session, or the stored one is stale: show the public page
  //
  // Whether a session exists is readable from storage on the first frame, long
  // before Firebase Auth has rehydrated its token, and holding the landing page
  // back for that moment is what keeps a returning member off the marketing
  // page. Storage cannot be read during the hydration render, hence the state:
  // both effects below are gated on it, so nothing redirects before the read
  // has happened.
  const [status, setStatus] = useState('unknown')

  useEffect(() => {
    // A demo tab counts as signed in: it holds back the landing page, whose
    // signup form has no business with the demo's made-up family, and goes on
    // to the demo's home.
    const session = hasStoredSession() || isDemo
    // Reading client-only storage after hydration is what this effect is for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStatus(session ? 'restoring' : 'public')
    // Nothing to wait for — send subdomain visitors on immediately, as before.
    if (!session && opensOnLogin()) navigate('/login', { replace: true })
  }, [navigate, isDemo])

  useEffect(() => {
    if (status === 'unknown') return
    if (isAuthenticated) {
      navigate('/home', { replace: true })
      return
    }
    // Still rehydrating the auth token: keep holding.
    if (loading) return
    // Resolved as signed out — the stored family id outlived its session (signed
    // out in another tab, credentials revoked). Fall through to the public page.
    // The auth SDK is the external system this synchronizes with, and it has no
    // render-time read to derive from.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStatus('public')
    if (opensOnLogin()) navigate('/login', { replace: true })
  }, [status, isAuthenticated, loading, navigate])

  // Safety valve, mirroring LoginPage's: if auth never settles (blocked
  // IndexedDB, a stalled SDK init) the shell would otherwise be a permanently
  // blank page where the landing page used to be. Giving up shows the public
  // page; a late-arriving session still redirects via the effect above.
  useEffect(() => {
    if (status !== 'restoring') return
    const id = setTimeout(() => setStatus('public'), 5000)
    return () => clearTimeout(id)
  }, [status])

  // Uncover the page once this route knows what it is showing. Runs after the
  // commit that rendered the shell or the landing page, so the markup being
  // revealed is already the right one.
  useEffect(() => {
    if (status === 'unknown') return
    uncoverPage()
  }, [status])

  if (status === 'restoring') return <PageLoader />
  return <LandingPage lng={lng} />
}

function PageLoader() {
  return <div className="min-h-screen bg-cream" aria-hidden="true" />
}

// /demo — opens the demo family in this tab (src/demo/). A hard navigation, so
// the app starts over on the demo's own database instead of switching under
// whatever was running.
function DemoEntry() {
  const { search } = useLocation()
  useEffect(() => {
    enterDemo(demoTarget(search))
  }, [search])
  return <PageLoader />
}

// Signing in, signing up and redeeming an invite are for a real family, so a
// demo tab leaves the demo first — the same address again, loaded without it.
function OutsideDemo({ children }) {
  const { isDemo } = useAuth()
  const { pathname, search } = useLocation()
  useEffect(() => {
    if (isDemo) exitDemo(pathname + search)
  }, [isDemo, pathname, search])
  return isDemo ? <PageLoader /> : children
}

function DemoBannerSlot() {
  const { isDemo } = useAuth()
  if (!isDemo) return null
  return (
    <Suspense fallback={null}>
      <DemoBanner />
    </Suspense>
  )
}

// Lifts index.html's pre-hydration cover on every path but the landing page's
// ("/", "/de"), which RootRoute handles because it has its own decision to make
// first. It renders inside the same <Suspense> as the page, so its effect runs
// only once the page itself has committed: while a lazy page is still loading,
// React keeps the pre-rendered landing markup in place of the boundary during
// hydration, and uncovering before then is exactly the flash the cover exists
// to hide.
function RevealPage() {
  const { pathname } = useLocation()
  useEffect(() => {
    if (!Object.values(LANDING_PATHS).includes(pathname)) uncoverPage()
  }, [pathname])
  return null
}

// Vercel's analytics and speed insights scripts are only served on Vercel
// deployments; on localhost, the preview server, or any other host they 404
// and log console errors. Gate them to real hosts so they stay silent locally
// (and in Lighthouse runs) while still reporting from production. Even there,
// filterAnalyticsEvent lets only the public pages through.
function SiteAnalytics() {
  // Decided once at first render. On the server (pre-render) there is no window,
  // so it stays off; <Analytics /> and <SpeedInsights /> emit no DOM either way,
  // so there is no hydration mismatch. Reads the host lazily to keep it out of
  // an effect.
  const [enabled] = useState(() => {
    if (typeof window === 'undefined') return false
    const host = window.location.hostname
    return !(host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local'))
  })
  return enabled ? (
    <>
      <Analytics beforeSend={filterAnalyticsEvent} />
      <SpeedInsights beforeSend={filterAnalyticsEvent} />
    </>
  ) : null
}

// Keeps the <html lang> attribute in sync with the language the page is shown
// in. The static pre-rendered "/" stays "en" (no window during pre-render);
// this updates it client-side after hydration, on every language change and on
// every navigation, since Arabic and French cover only some pages.
function HtmlLangSync() {
  const { i18n: i18nInstance } = useTranslation()
  const { pathname } = useLocation()
  useEffect(() => {
    if (typeof document === 'undefined') return
    const apply = (lng) => {
      const shown = shownLanguage(lng, pathname)
      document.documentElement.lang = shown
      document.documentElement.dir = isRtl(shown) ? 'rtl' : 'ltr'
    }
    apply(i18nInstance.language)
    i18nInstance.on('languageChanged', apply)
    return () => i18nInstance.off('languageChanged', apply)
  }, [i18nInstance, pathname])
  return null
}

// Rendered for admins only: nobody else sees the bar or needs the moment
// encryption, so nobody else downloads them.
function AdminNavSlot() {
  const { isAdmin } = useAuth()
  if (!isAdmin) return null
  return (
    <>
      <Suspense fallback={null}>
        <AdminMobileBottomNav />
      </Suspense>
      {/* Its own boundary, so the bar does not wait for it. */}
      <Suspense fallback={null}>
        <MomentTextEncryption />
      </Suspense>
    </>
  )
}

// Push notifications are for signed-in members; a signed-out visit never loads
// them (or the Firestore code they bring).
function SignedInChrome() {
  const { isAuthenticated } = useAuth()
  if (!isAuthenticated) return null
  return (
    <Suspense fallback={null}>
      <AppNotifications />
    </Suspense>
  )
}

// Root layout: providers + global UI shared by every route. The active route's
// element renders into <Outlet />. Replaces the old <BrowserRouter>/<Routes> tree
// so vite-react-ssg can drive the data router and pre-render static routes.
function Layout() {
  return (
    <I18nextProvider i18n={i18n}>
      <AuthProvider>
        <HtmlLangSync />
        <DemoBannerSlot />
        <Suspense fallback={<PageLoader />}>
          <Outlet />
          <RevealPage />
        </Suspense>
        <AdminNavSlot />
        <PWAInstallPrompt />
        <SignedInChrome />
        <SiteAnalytics />
      </AuthProvider>
    </I18nextProvider>
  )
}

// Helper to wrap a protected page element. Keeps the route table compact.
const protect = (element) => <ProtectedRoute>{element}</ProtectedRoute>
// For pages backed by collections firestore.rules gates on isFamilyAdmin. A
// viewer reaching one by URL would otherwise mount a listener the rules deny
// and be left looking at nothing.
const protectAdmin = (element) => <ProtectedRoute adminOnly>{element}</ProtectedRoute>

// Route table consumed by ViteReactSSG (src/main.jsx). Only the public pages in
// src/prerenderedRoutes.js are pre-rendered to static HTML; all other routes
// stay client-side (see the includedRoutes filter in main.jsx).
export const routes = [
  {
    path: '/',
    element: <Layout />,
    // Recovers stale tabs after a deploy (auto-reload) and turns any other
    // routing/render error into a branded screen instead of a raw stack trace.
    errorElement: <RouteErrorScreen />,
    children: [
      { index: true, element: <RootRoute /> },
      // The landing page in German, at an address of its own (LANDING_PATHS).
      { path: 'de', element: <RootRoute lng="de" /> },
      { path: 'ar', element: <RootRoute lng="ar" /> },
      { path: 'fr', element: <RootRoute lng="fr" /> },
      { path: 'login', element: <OutsideDemo><LoginPage /></OutsideDemo> },
      { path: 'family/:slug', element: <OutsideDemo><LoginPage /></OutsideDemo> },
      { path: 'signup', element: <OutsideDemo><SignupPage /></OutsideDemo> },
      { path: 'invite', element: <OutsideDemo><InviteRedeemPage /></OutsideDemo> },
      { path: 'demo', element: <DemoEntry /> },
      // The public birth sky, one address per language (src/seoRoutes.js).
      ...Object.entries(BIRTH_SKY_PATHS).map(([lng, path]) => ({
        path: path.slice(1),
        element: <PublicBirthSkyPage lng={lng} />,
      })),
      // Its first German address; vercel.json redirects it on the site.
      { path: 'geburtshimmel', element: <Navigate to={BIRTH_SKY_PATHS.de} replace /> },
      { path: 'birth-sky/continue', element: protectAdmin(<BirthSkyContinuePage />) },
      { path: 'birth-sky/poster', element: protectAdmin(<BirthSkyPosterPage />) },

      // Public legal / informational pages (linked from the footer).
      { path: 'terms', element: <LegalPage docKey="terms" /> },
      { path: 'privacy-policy', element: <LegalPage docKey="privacy-policy" /> },
      { path: 'contact', element: <LegalPage docKey="contact" /> },
      { path: 'safety', element: <LegalPage docKey="safety" /> },
      // Feature pages, one address per language (src/seoRoutes.js).
      ...FEATURE_PAGES.flatMap(({ id, paths }) =>
        Object.entries(paths).map(([lng, path]) => ({
          path: path.slice(1),
          element: <FeaturePage id={id} lng={lng} />,
        })),
      ),
      { path: 'home', element: protect(<HomePage />) },
      // The first steps of a new family, where SignupPage leads once it exists.
      { path: 'welcome', element: protectAdmin(<WelcomePage />) },
      { path: 'memory/:id', element: protect(<MemoryDetailPage />) },
      { path: 'moments', element: protect(<MomentsAllPage />) },
      // The monthly best-of — where its push on the 1st leads. The whole
      // family's, like the moments it is made of.
      { path: 'best-of/:month', element: protect(<BestOfPage />) },
      { path: 'advent', element: protect(<AdventPage />) },
      { path: 'timeline', element: protect(<SmartTimelinePage />) },
      // Everyone's: a viewer sets language, text size and notifications here,
      // and only admins are shown the family's settings below them.
      { path: 'settings', element: protect(<SettingsPage />) },
      { path: 'settings/login-designer', element: protectAdmin(<LoginDesignerPage />) },
      { path: 'journal', element: protectAdmin(<KidsJournalPage />) },
      { path: 'journal/:childId', element: protectAdmin(<JournalArchivePage />) },
      { path: 'journal/:childId/sky', element: protectAdmin(<BirthSkyPage />) },
      { path: 'journal/:childId/new', element: protectAdmin(<JournalEntryPage />) },
      { path: 'journal/:childId/edit/:entryId', element: protectAdmin(<JournalEntryPage />) },
      { path: 'journal/:childId/view/:entryId', element: protectAdmin(<JournalDetailPage />) },
      { path: 'blackbox', element: protect(<BlackBoxPage />) },
      { path: 'blackbox/new', element: protectAdmin(<CreateBlackBoxPage />) },
      // Recipes are read by viewers too, the ones an admin has shared; writing
      // one stays with the admins.
      { path: 'recipes', element: protect(<RecipesPage />) },
      { path: 'recipes/new', element: protectAdmin(<CreateRecipePage />) },
      { path: 'recipes/:id', element: protect(<RecipeJourneyPage />) },
      { path: 'recipes/:id/fork', element: protectAdmin(<CreateRecipePage />) },
      { path: 'recipes/:id/edit', element: protectAdmin(<CreateRecipePage mode="edit" />) },
      { path: 'recipes/:rootId/version/:versionId', element: protect(<RecipeVersionDetailPage />) },
      { path: 'scrapbook', element: protectAdmin(<ScrapbooksPage />) },
      { path: 'scrapbook/:id', element: protectAdmin(<ScrapbookEditorPage />) },
      // Collages and highlight videos — a gallery and an editor each.
      { path: 'collages', element: protectAdmin(<CollagesPage />) },
      { path: 'collage/:id', element: protectAdmin(<CollageEditorPage />) },
      { path: 'highlights', element: protectAdmin(<HighlightsPage />) },
      { path: 'highlight/:id', element: protectAdmin(<HighlightEditorPage />) },
      // "Our Year" — the couple's recurring review. Private to two people;
      // the pages and the security rules both enforce that.
      { path: 'our-year', element: protectAdmin(<OurYearPage />) },
      { path: 'our-year/setup', element: protectAdmin(<OurYearSetupPage />) },
      { path: 'our-year/:chapterId', element: protectAdmin(<OurYearChapterPage />) },
    ],
  },
]
