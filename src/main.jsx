// vite-react-ssg still imports react-router-dom/server.js when it pre-renders,
// a path React Router 7 no longer exports; patches/ (applied by patch-package
// on install) points that import at react-router-dom itself. Drop the patch
// once a vite-react-ssg release supports React Router 7. Until then, updating
// vite-react-ssg means checking that the patch still applies.
import { ViteReactSSG } from 'vite-react-ssg'
import './index.css'
import './i18n' // initialize i18next (runs in both Node pre-render and browser)
import { routes } from './App.jsx'
import { PRERENDERED_PATHS } from './prerenderedRoutes'
import { preloadAuthProvider } from './context/AuthContext'

// None of our routes define a data loader, yet vite-react-ssg attaches a hidden
// loader to every route on server-rendered pages. On the first client-side
// navigation that loader fetches `static-loader-data-manifest-<hash>.json` and
// calls .json() on the response. When the open tab predates the latest deploy
// (common with the PWA — the service worker keeps the old index.html alive),
// the old hashed manifest no longer exists on the server, Vercel's SPA rewrite
// answers with index.html + HTTP 200, and .json() throws
//   SyntaxError: Unexpected token '<', "<!DOCTYPE "... is not valid JSON
// inside the router — crashing an otherwise healthy page into the error screen.
// Pre-seeding the manifest as empty tells vite-react-ssg "no route has static
// loader data" (true for us — the emitted data files contain only nulls), so
// the fetch never happens at all. Remove this only if a route gains a real
// SSG-time loader whose data must be delivered to the client.
if (typeof window !== 'undefined') {
  window.__VITE_REACT_SSG_STATIC_LOADER_MANIFEST__ = {}
  window.__VITE_REACT_SSG_STATIC_LOADER_DATA__ = {}
  // Tells index.html's failsafe timeout the app is running and will lift the
  // pre-hydration cover itself (see src/utils/prehydrationCover.js).
  window.__KAYDO_BOOTED__ = true
}

// Pre-render the public pages — the marketing landing page and the legal pages —
// to static HTML. All other routes (auth + protected app) stay client-side
// rendered. vite-react-ssg reads this as a named export from the entry module.
// It lists nested routes without their parent's "/" ("terms"), so normalise
// before matching; the leading slash also reaches onPageRendered in
// vite.config.js, which stamps it on the page for index.html to compare with
// location.pathname.
export const includedRoutes = (paths) =>
  paths
    .map((path) => (path.startsWith('/') ? path : `/${path}`))
    .filter((path) => PRERENDERED_PATHS.includes(path))

export const createRoot = ViteReactSSG(
  { routes },
  ({ isClient }) => {
    // Register the PWA service worker only in the browser, never during the
    // Node pre-render pass.
    if (isClient) {
      // Firebase is not part of the startup bundle (context/AuthContext.jsx);
      // where it will be needed, fetch it now rather than when React asks.
      preloadAuthProvider()
      // A new worker used to reload the page the moment it took over, losing
      // whatever was being written; utils/reloadGuard.js waits for that.
      Promise.all([import('virtual:pwa-register'), import('./utils/reloadGuard')])
        .then(([{ registerSW }, { requestReload }]) => registerSW({ immediate: true, onNeedReload: requestReload }))
    }
  },
)
