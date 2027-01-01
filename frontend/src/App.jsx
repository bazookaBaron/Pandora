import { lazy, Suspense, useEffect, useRef } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider } from './contexts/AuthContext'
import ProtectedRoute from './components/ProtectedRoute'
import CommandPalette from './components/shared/CommandPalette'
import Footer from './components/Footer'
import { RouteErrorBoundary } from './components/shared/ErrorBoundary'
import SessionExpiredBanner from './components/shared/SessionExpiredBanner'
import FirstRunHost from './components/onboarding/FirstRunHost'
import BottomNav from './components/ui/BottomNav'
import { resetScrollLockIfIdle } from './lib/scrollLock'
import { useAnswersNeededCount } from './lib/useAutoApply'
import { AUTOAPPLY_ENABLED, MARKET_ENABLED, SIGNED_IN_HOME } from './lib/sections'
import { usePlanChangeRefetch } from './lib/useEntitlements'
import { trackPageview } from './lib/analytics'
import { createMutationCache } from './lib/mutationCache'
import { useAuth } from './contexts/AuthContext'
import { useOnboarding } from './lib/allRoles'
import { rememberExperience, rememberedExperience } from './lib/homeRoute'
import { marketPages, warmMarket } from './lib/useMarket'
import { recovery } from './lib/recovery'
import { forgetReturnTo, peekReturnTo } from './lib/returnTo'
import { hasOwnChrome, homeFor } from './pages/apply/paths'
import { NEW_UI } from './lib/newUiFlag'
import { marketPage, newRoutes } from './newui/routes'
import { firstPage, needsOnboarding } from './newui/welcome'
import { firstRun } from './pages/welcome/flow'

// the redesign's bars, menu and cart (VITE_NEW_UI=1, docs/NEW-UI.md)
const NewShell = NEW_UI ? lazy(() => import('./newui/Shell')) : null

// Phase 1.5: every page component is code-split behind React.lazy so the
// production entry chunk no longer ships reactflow / monaco / jszip /
// html-to-image / react-markdown to routes that don't use them.
const AuthPage = lazy(() => import('./pages/AuthPage'))
const LandingPage = lazy(() => import('./pages/LandingPage'))
const HomePage = lazy(() => import('./pages/HomePage'))
const ProfilePage = lazy(() => import('./pages/ProfilePage'))
const PricingPage = lazy(() => import('./pages/PricingPage'))
const PreparePage = lazy(() => import('./pages/PreparePage'))
const DSAListPage = lazy(() => import('./pages/dsa/DSAListPage'))
const DSACompanyPage = lazy(() => import('./pages/dsa/DSACompanyPage'))
const LLDListPage = lazy(() => import('./pages/lld/LLDListPage'))
const LLDProblemPage = lazy(() => import('./pages/lld/LLDProblemPage'))
const HLDListPage = lazy(() => import('./pages/hld/HLDListPage'))
const HLDWorkspacePage = lazy(() => import('./pages/hld/HLDWorkspacePage'))
const InterviewPage = lazy(() => import('./pages/interview/InterviewPage'))
const ReferralsPage = lazy(() => import('./pages/referrals/ReferralsPage'))
const AutoApplyLanding = lazy(() => import('./pages/autoapply/AutoApplyLanding'))
const AutoApplyAccount = lazy(() => import('./pages/autoapply/AccountPage'))
const AutoApplyBuy = lazy(() => import('./pages/apply/BuyRoute'))
const AutoApplyBatchDetail = lazy(() => import('./pages/autoapply/BatchDetailPage'))
const AutoApplyBatchAnswers = lazy(() => import('./pages/autoapply/AnswersReviewPage'))
const AutoApplyNeedsYou = lazy(() => import('./pages/autoapply/NeedsYouPage'))
const AutoApplySavedAnswers = lazy(() => import('./pages/autoapply/SavedAnswersPage'))
const AutoApplyInbox = lazy(() => import('./pages/autoapply/InboxPage'))
const AutoApplyHealth = lazy(() => import('./pages/autoapply/HealthPage'))
// all-roles pages: every one of them goes to "/" while the server switch is off
const WelcomePage = lazy(() => import('./pages/welcome/WelcomePage'))
const ApplyApp = lazy(() => import('./pages/apply/ApplyApp'))
// public market pages (VITE_MARKET=1); without the flag /market goes to "/" like any unknown address
const PublicMarket = lazy(marketPages.site)

const TermsPage = lazy(() => import('./pages/LegalPages').then(m => ({ default: m.TermsPage })))
const PrivacyPage = lazy(() => import('./pages/LegalPages').then(m => ({ default: m.PrivacyPage })))
const RefundPage = lazy(() => import('./pages/LegalPages').then(m => ({ default: m.RefundPage })))
const ContactPage = lazy(() => import('./pages/LegalPages').then(m => ({ default: m.ContactPage })))

const AboutPage = lazy(() => import('./pages/StaticPages').then(m => ({ default: m.AboutPage })))
const BlogPage = lazy(() => import('./pages/StaticPages').then(m => ({ default: m.BlogPage })))
const BlogPostPage = lazy(() => import('./pages/StaticPages').then(m => ({ default: m.BlogPostPage })))
const GuidelinesPage = lazy(() => import('./pages/StaticPages').then(m => ({ default: m.GuidelinesPage })))
const LegalPrivacyScaffold = lazy(() => import('./pages/StaticPages').then(m => ({ default: m.LegalPrivacyScaffold })))
const LegalTermsScaffold = lazy(() => import('./pages/StaticPages').then(m => ({ default: m.LegalTermsScaffold })))
const FAQPage = lazy(() => import('./pages/StaticPages').then(m => ({ default: m.FaqPage })))
const SubscriptionSuccessPage = lazy(() => import('./pages/StaticPages').then(m => ({ default: m.SubscriptionSuccessPage })))

// Key problem pages by their route param so navigating /lld/a -> /lld/b (e.g.
// from the command palette) remounts with fresh state instead of carrying the
// previous problem's editor/whiteboard state over.
function KeyedLLDProblem() {
    const { slug } = useParams()
    return <LLDProblemPage key={slug} />
}
function KeyedHLDWorkspace() {
    const { id } = useParams()
    return <HLDWorkspacePage key={id} />
}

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
    const page = NEW_UI ? marketPage : marketPages.site
    if (/^\/market(\/|$)/.test(pathname)) page().catch(() => {})
    if (/^\/(apply\/)?market\/?$/.test(pathname)) warmMarket(queryClient, new URLSearchParams(search).get('c'), NEW_UI)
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

function RouteFallback() {
    return (
        <div className="loading-screen">
            <div className="spinner-lg"></div>
        </div>
    )
}

// Bottom bar with the Auto Apply "answers needed" badge (shares the needs-you query cache).
function AppBottomNav() {
    const answers = useAnswersNeededCount({ enabled: AUTOAPPLY_ENABLED })
    return <BottomNav badges={AUTOAPPLY_ENABLED && answers ? { autoapply: answers } : undefined} />
}

// "/" and "/autoapply" open /apply for accounts that use the all-roles app. On "/" everyone else who is signed in goes to SIGNED_IN_HOME.
function StartPage({ children }) {
    const { user, loading } = useAuth()
    const { pathname } = useLocation()
    const q = useOnboarding()
    const uid = user?.id
    const experience = q.data ? (q.data.enabled ? q.data.experience : null) : undefined
    useEffect(() => { if (uid && experience !== undefined) rememberExperience(uid, experience) }, [uid, experience])
    const waiting = uid && q.isPending && !q.isError
    // a new account starts with the questions until they are finished
    const ask = !!uid && pathname === '/' && !waiting && (NEW_UI ? needsOnboarding(uid, q.data) : firstRun({ pathname, createdAt: user.created_at, state: q.data }) === 'welcome')
    // The page asked for before signing in. Read once and kept for this visit, because the store is emptied right after.
    const back = useRef(undefined)
    if (uid && pathname === '/' && !waiting && back.current === undefined) back.current = ask && !NEW_UI ? null : peekReturnTo()
    useEffect(() => { if (uid && pathname === '/' && !waiting) forgetReturnTo() }, [uid, pathname, waiting])
    if (pathname === '/' && back.current) return <Navigate to={firstPage(ask, back.current)} replace />
    const to = !NEW_UI && uid && homeFor(pathname, q.data)
    if (to) return <Navigate to={to} replace />
    if (pathname === '/') {
        // the landing page is for visitors: a signed-in user goes to their own start page
        if (loading || waiting) return <RouteFallback />
        if (uid) {
            return <Navigate to={NEW_UI ? firstPage(ask) : ask ? '/welcome' : SIGNED_IN_HOME} replace />
        }
    } else if (waiting && rememberedExperience(uid) === 'all') return <RouteFallback />
    return children
}

// The all-roles pages draw their own bars.
function SiteChrome({ children }) {
    const { pathname } = useLocation()
    return hasOwnChrome(pathname) ? null : children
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
                    <CommandPalette />
                    <SessionExpiredBanner />
                    {!NEW_UI && <FirstRunHost />}
                    {NEW_UI && <Suspense fallback={null}><NewShell /></Suspense>}
                    <RouteErrorBoundary>
                    <Suspense fallback={<RouteFallback />}>
                    <Routes>
                        {NEW_UI && newRoutes}
                        <Route path="/auth" element={<AuthPage />} />
                        {/* Content is browsable logged-out (free-tier view); the
                            server applies free caps for anonymous requests. Only
                            /profile, /subscription/success stay behind auth. */}
                        <Route path="/" element={<StartPage><LandingPage /></StartPage>} />
                        <Route path="/optimizer" element={<HomePage />} />
                        <Route path="/profile" element={<ProtectedRoute><ProfilePage /></ProtectedRoute>} />
                        <Route path="/pricing" element={<PricingPage />} />
                        <Route path="/terms" element={<TermsPage />} />
                        <Route path="/privacy" element={<PrivacyPage />} />
                        <Route path="/refunds" element={<RefundPage />} />
                        <Route path="/contact" element={<ContactPage />} />
                        <Route path="/about" element={<AboutPage />} />
                        <Route path="/blog" element={<BlogPage />} />
                        <Route path="/blog/:slug" element={<BlogPostPage />} />
                        {/* "Question Bank" = the existing Interview Questions page. */}
                        <Route path="/questions" element={<Navigate to="/interview" replace />} />
                        <Route path="/faq" element={<FAQPage />} />
                        <Route path="/legal/privacy" element={<LegalPrivacyScaffold />} />
                        <Route path="/legal/terms" element={<LegalTermsScaffold />} />
                        <Route path="/legal/guidelines" element={<GuidelinesPage />} />
                        <Route path="/subscription/success" element={<ProtectedRoute><SubscriptionSuccessPage /></ProtectedRoute>} />
                        <Route path="/dashboard" element={<Navigate to="/profile" replace />} />
                        <Route path="/prepare" element={<PreparePage />} />
                        <Route path="/dsa" element={<DSAListPage />} />
                        <Route path="/dsa/company/:companyName" element={<DSACompanyPage />} />
                        <Route path="/lld" element={<LLDListPage />} />
                        <Route path="/lld/:slug" element={<KeyedLLDProblem />} />
                        <Route path="/hld" element={<HLDListPage />} />
                        <Route path="/hld/:id" element={<KeyedHLDWorkspace />} />
                        <Route path="/interview" element={<InterviewPage />} />
                        <Route path="/referrals" element={<ReferralsPage />} />
                        <Route path="/autoapply" element={<ProtectedRoute><StartPage><AutoApplyLanding /></StartPage></ProtectedRoute>} />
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
                        <Route path="/welcome" element={<ProtectedRoute><WelcomePage /></ProtectedRoute>} />
                        <Route path="/welcome/:step" element={<ProtectedRoute><WelcomePage /></ProtectedRoute>} />
                        <Route path="/apply/*" element={<ApplyApp />} />
                        {MARKET_ENABLED && <Route path="/market" element={<PublicMarket />} />}
                        {MARKET_ENABLED && <Route path="/market/:role" element={<PublicMarket />} />}
                        <Route path="*" element={<Navigate to="/" replace />} />
                    </Routes>
                    </Suspense>
                    </RouteErrorBoundary>
                    {/* Global footer — appears under every route. */}
                    <SiteChrome>{NEW_UI ? <div className="sys-footer-slot"><Footer /></div> : <Footer />}</SiteChrome>
                    {/* Phone tab bar (< 768px, CSS-hidden above). Body padding keeps content clear of it. */}
                    {!NEW_UI && <SiteChrome><AppBottomNav /></SiteChrome>}
                </AuthProvider>
            </BrowserRouter>
        </QueryClientProvider>
    )
}
