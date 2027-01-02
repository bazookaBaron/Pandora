import { lazy, Suspense, useEffect, useRef } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider } from './contexts/AuthContext'
import ProtectedRoute from './components/ProtectedRoute'
import Foot from './newui/Foot'
import ErrorBoundary, { RouteErrorBoundary } from './components/shared/ErrorBoundary'
import SessionExpiredBanner from './components/shared/SessionExpiredBanner'
import { resetScrollLockIfIdle } from './lib/scrollLock'
import { MARKET_ENABLED } from './lib/sections'
import { usePlanChangeRefetch } from './lib/useEntitlements'
import { trackPageview } from './lib/analytics'
import { createMutationCache } from './lib/mutationCache'
import { useAuth } from './contexts/AuthContext'
import { useOnboarding } from './lib/allRoles'
import { warmMarket } from './lib/useMarket'
import { recovery } from './lib/recovery'
import { forgetReturnTo, peekReturnTo } from './lib/returnTo'
import { retiredTo } from './lib/retired'
import { useNewDeploy } from './lib/newDeploy'
import { isBare } from './newui/nav'
import { marketPage, newRoutes } from './newui/routes'
import { firstPage, needsOnboarding } from './newui/welcome'

// the bars, the menu and the cart (docs/NEW-UI.md)
const Shell = lazy(() => import('./newui/Shell'))

// Phase 1.5: every page component is code-split behind React.lazy so the
// production entry chunk does not ship jszip / react-markdown to routes that
// don't use them.
const LandingPage = lazy(() => import('./newui/pages/Landing'))
const AutoApplyAccount = lazy(() => import('./pages/autoapply/AccountPage'))
const AutoApplyBuy = lazy(() => import('./pages/apply/BuyRoute'))
const AutoApplyBatchDetail = lazy(() => import('./pages/autoapply/BatchDetailPage'))
const AutoApplyBatchAnswers = lazy(() => import('./pages/autoapply/AnswersReviewPage'))
const AutoApplyNeedsYou = lazy(() => import('./pages/autoapply/NeedsYouPage'))
const AutoApplySavedAnswers = lazy(() => import('./pages/autoapply/SavedAnswersPage'))
const AutoApplyInbox = lazy(() => import('./pages/autoapply/InboxPage'))
const AutoApplyHealth = lazy(() => import('./pages/autoapply/HealthPage'))

const queryClient = new QueryClient({
    mutationCache: createMutationCache(),
    defaultOptions: {
        queries: {
            retry: 1,
            // Phase 0.6: stop the refetch-on-every-focus / refetch-on-remount
            // storm. Per-query staleTime overrides where a page wants fresher.
            staleTime: 30_000,
            gcTime: 10 * 60_000,
            refetchOnWindowFocus: false,
        }
    }
})

// A market address: fetch its code and numbers now, next to the sign-in check instead of after it.
if (MARKET_ENABLED && typeof window !== 'undefined') {
    const { pathname, search } = window.location
    if (/^\/market(\/|$)/.test(pathname)) marketPage().catch(() => {})
    if (/^\/(apply\/)?market\/?$/.test(pathname)) warmMarket(queryClient, new URLSearchParams(search).get('c'))
}

// Don't let the browser restore the previous scroll position on reload/back —
// every page should start at the top.
if (typeof window !== 'undefined' && 'scrollRestoration' in window.history) {
    window.history.scrollRestoration = 'manual'
}

// On every route change (and initial load), jump the viewport back to the top.
// In-page anchor links (#hash) are left alone so they can still scroll to target.
function ScrollToTop() {
    const { pathname, hash } = useLocation()
    useEffect(() => {
        resetScrollLockIfIdle()
        if (hash) return
        window.scrollTo(0, 0)
        document.documentElement.scrollTop = 0
        document.body.scrollTop = 0
    }, [pathname, hash])
    return null
}

// SPA pageviews: posthog-js is initialised with capture_pageview:false, and
// nothing called trackPageview(), so PostHog recorded zero $pageview events
// (verified 2026-11-13: none in 30 days). Fire one per client-side navigation.
function PageviewTracker() {
    const { pathname } = useLocation()
    useEffect(() => {
        trackPageview()
    }, [pathname])
    return null
}

function PlanChangeRefetch() {
    usePlanChangeRefetch()
    return null
}

// A password-reset link that opened another page (Supabase falls back to the site's own address) still gets the form on /auth.
function RecoveryRedirect() {
    const navigate = useNavigate()
    useEffect(() => {
        if (recovery.pending() && window.location.pathname !== '/auth') navigate('/auth', { replace: true })
    }, []) // eslint-disable-line react-hooks/exhaustive-deps
    return null
}

// Shown while a lazy route chunk is in flight. Matches ProtectedRoute's markup.
// Redirect that keeps ?query and #hash (old /autoapply/setup?step=x#y deep links).
// `to` may carry its own ?query / #hash: those are merged with the incoming ones
// (incoming query wins on key clash; incoming hash wins, else the target's).
function RedirectKeep({ to }) {
    const { search, hash } = useLocation()
    const [pathAndQuery, toHash = ''] = to.split('#')
    const [pathname, toQuery = ''] = pathAndQuery.split('?')
    const merged = new URLSearchParams(toQuery)
    new URLSearchParams(search).forEach((v, k) => merged.set(k, v))
    const qs = merged.toString()
    return <Navigate to={{ pathname, search: qs ? `?${qs}` : '', hash: hash || (toHash ? `#${toHash}` : '') }} replace />
}

// Addresses of the removed prep and referral pages (the server sends a 301; this covers links inside the open app).
const RETIRED_PATHS = ['/prepare/*', '/dsa/*', '/lld/*', '/hld/*', '/interview/*', '/questions/*', '/referrals/*', '/legal/guidelines', '/profile/*']
function Retired() {
    const { pathname, search } = useLocation()
    return <Navigate to={retiredTo(pathname, search) || '/'} replace />
}

function RouteFallback() {
    return (
        <div className="loading-screen">
            <div className="spinner-lg"></div>
        </div>
    )
}

// "/": the landing page for visitors. Signed in: the page asked for before signing in, else the first questions (once), else /jobs.
function StartPage({ children }) {
    const { user, loading } = useAuth()
    const q = useOnboarding()
    const uid = user?.id
    const waiting = loading || !!(uid && q.isPending && !q.isError)
    // Read once and kept for this visit, because the store is emptied right after.
    const back = useRef(undefined)
    if (uid && !waiting && back.current === undefined) back.current = peekReturnTo()
    useEffect(() => { if (uid && !waiting) forgetReturnTo() }, [uid, waiting])
    if (waiting) return <RouteFallback />
    if (uid) return <Navigate to={firstPage(needsOnboarding(uid, q.data), back.current)} replace />
    return children
}

function OldPageFooter() {
    const { pathname } = useLocation()
    return isBare(pathname) ? null : <div className="nui sys-footer-slot"><Foot /></div>
}

// A tab left open loads the new version of the site on a page change (lib/newDeploy.js).
function NewDeploy() {
    useNewDeploy(queryClient)
    return null
}

export default function App() {
    return (
        <QueryClientProvider client={queryClient}>
            <BrowserRouter>
                <AuthProvider>
                    <ScrollToTop />
                    <PageviewTracker />
                    <PlanChangeRefetch />
                    <RecoveryRedirect />
                    <NewDeploy />
                    <SessionExpiredBanner />
                    <ErrorBoundary fallback={() => null}><Suspense fallback={null}><Shell /></Suspense></ErrorBoundary>
                    <RouteErrorBoundary>
                    <Suspense fallback={<RouteFallback />}>
                    <Routes>
                        {newRoutes}
                        <Route path="/" element={<StartPage><LandingPage /></StartPage>} />
                        <Route path="/dashboard" element={<Navigate to="/profile" replace />} />
                        {RETIRED_PATHS.map((path) => <Route key={path} path={path} element={<Retired />} />)}
                        <Route path="/autoapply/account" element={<ProtectedRoute><AutoApplyAccount /></ProtectedRoute>} />
                        <Route path="/autoapply/setup" element={<RedirectKeep to="/autoapply/account" />} />
                        <Route path="/autoapply/profile" element={<RedirectKeep to="/autoapply/account" />} />
                        <Route path="/autoapply/accounts" element={<RedirectKeep to="/autoapply/account#sites" />} />
                        <Route path="/autoapply/stats" element={<RedirectKeep to="/autoapply/account#stats" />} />
                        <Route path="/autoapply/batches" element={<Navigate to="/autoapply" replace />} />
                        <Route path="/autoapply/interviews" element={<RedirectKeep to="/autoapply/inbox?f=interview" />} />
                        <Route path="/autoapply/buy" element={<ProtectedRoute><AutoApplyBuy /></ProtectedRoute>} />
                        <Route path="/autoapply/batches/:id" element={<ProtectedRoute><AutoApplyBatchDetail /></ProtectedRoute>} />
                        <Route path="/autoapply/batches/:id/answers" element={<ProtectedRoute><AutoApplyBatchAnswers /></ProtectedRoute>} />
                        <Route path="/autoapply/needs-you" element={<ProtectedRoute><AutoApplyNeedsYou /></ProtectedRoute>} />
                        <Route path="/autoapply/answers" element={<ProtectedRoute><AutoApplySavedAnswers /></ProtectedRoute>} />
                        <Route path="/autoapply/inbox" element={<ProtectedRoute><AutoApplyInbox /></ProtectedRoute>} />
                        <Route path="/autoapply/admin/health" element={<ProtectedRoute><AutoApplyHealth /></ProtectedRoute>} />
                        <Route path="*" element={<Navigate to="/" replace />} />
                    </Routes>
                    </Suspense>
                    </RouteErrorBoundary>
                    {/* Pages of the redesign bring their own footer (newui/kit.jsx); this one is for the rest. */}
                    <OldPageFooter />
                </AuthProvider>
            </BrowserRouter>
        </QueryClientProvider>
    )
}
