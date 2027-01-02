// Addresses of the site: one page file each, loaded when opened. App.jsx puts these first, so a line here wins over a route with the
// same path there. Without VITE_MARKET=1, /market goes to "/" like any unknown address.
import { lazy } from 'react'
import { Navigate, Route, useLocation } from 'react-router-dom'
import ProtectedRoute from '../components/ProtectedRoute'
import { MARKET_ENABLED } from '../lib/sections'
import { movedTo } from './nav'

const Jobs = lazy(() => import('./pages/Jobs'))
export const marketPage = () => import('./pages/Market')
const Market = lazy(marketPage)
const Contacts = lazy(() => import('./pages/Contacts'))
const AutoApply = lazy(() => import('./pages/AutoApply'))
const Profile = lazy(() => import('./pages/Profile'))
const Login = lazy(() => import('./pages/Login'))
const Onboarding = lazy(() => import('./pages/Onboarding'))
const Resume = lazy(() => import('./pages/Resume'))
const Pricing = lazy(() => import('./pages/Pricing'))
const Faq = lazy(() => import('./pages/Faq'))
const About = lazy(() => import('./pages/About'))
const Contact = lazy(() => import('./pages/Contact'))
const Subscribed = lazy(() => import('./pages/Subscribed'))
const blog = (name) => lazy(() => import('./pages/Blog').then((m) => ({ default: m[name] })))
const [BlogList, BlogPost] = ['BlogList', 'BlogPost'].map(blog)
const legal = (name) => lazy(() => import('./pages/Legal').then((m) => ({ default: m[name] })))
const [Terms, Privacy, Refunds, PrivacyShort, TermsShort] = ['TermsPage', 'PrivacyPage', 'RefundsPage', 'PrivacyShortPage', 'TermsShortPage'].map(legal)

const BuyBatch = lazy(() => import('./pages/BuyBatch'))
const Batch = lazy(() => import('./pages/Batch'))
const BatchAnswers = lazy(() => import('./pages/BatchAnswers'))
const NeedsYou = lazy(() => import('./pages/NeedsYou'))
const SavedAnswers = lazy(() => import('./pages/SavedAnswers'))
const Results = lazy(() => import('./pages/Results'))
const Inbox = lazy(() => import('./pages/Inbox'))
const Health = lazy(() => import('./pages/Health'))

const own = (el) => <ProtectedRoute>{el}</ProtectedRoute>
function Moved() {
    const { pathname, search, hash } = useLocation()
    return <Navigate to={movedTo(pathname) + search + hash} replace />
}

export const newRoutes = [
    <Route key="jobs" path="/jobs" element={<Jobs />} />,
    MARKET_ENABLED && <Route key="market" path="/market" element={<Market />} />,
    MARKET_ENABLED && <Route key="market-role" path="/market/:role" element={<Market />} />,
    <Route key="contacts" path="/contacts" element={<Contacts />} />,
    <Route key="auto" path="/autoapply" element={own(<AutoApply />)} />,
    <Route key="auto-account" path="/autoapply/account" element={own(<Results />)} />,
    <Route key="auto-buy" path="/autoapply/buy" element={own(<BuyBatch />)} />,
    <Route key="auto-batch" path="/autoapply/batches/:id" element={own(<Batch />)} />,
    <Route key="auto-used" path="/autoapply/batches/:id/answers" element={own(<BatchAnswers />)} />,
    <Route key="auto-needs" path="/autoapply/needs-you" element={own(<NeedsYou />)} />,
    <Route key="auto-answers" path="/autoapply/answers" element={own(<SavedAnswers />)} />,
    <Route key="auto-inbox" path="/autoapply/inbox" element={own(<Inbox />)} />,
    <Route key="auto-health" path="/autoapply/admin/health" element={own(<Health />)} />,
    <Route key="profile" path="/profile" element={own(<Profile />)} />,
    <Route key="auth" path="/auth" element={<Login />} />,
    <Route key="welcome" path="/welcome" element={own(<Onboarding />)} />,
    <Route key="welcome-step" path="/welcome/:step" element={own(<Onboarding />)} />,
    <Route key="apply" path="/apply/*" element={<Moved />} />,
    <Route key="optimizer" path="/optimizer" element={<Resume />} />,
    <Route key="pricing" path="/pricing" element={<Pricing />} />,
    <Route key="subscribed" path="/subscription/success" element={own(<Subscribed />)} />,
    <Route key="blog" path="/blog" element={<BlogList />} />,
    <Route key="post" path="/blog/:slug" element={<BlogPost />} />,
    <Route key="faq" path="/faq" element={<Faq />} />,
    <Route key="about" path="/about" element={<About />} />,
    <Route key="contact" path="/contact" element={<Contact />} />,
    <Route key="terms" path="/terms" element={<Terms />} />,
    <Route key="privacy" path="/privacy" element={<Privacy />} />,
    <Route key="refunds" path="/refunds" element={<Refunds />} />,
    <Route key="legal-privacy" path="/legal/privacy" element={<PrivacyShort />} />,
    <Route key="legal-terms" path="/legal/terms" element={<TermsShort />} />,
]
