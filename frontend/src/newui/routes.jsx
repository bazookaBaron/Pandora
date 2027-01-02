// Addresses of the redesign: one page file each, loaded when opened. App.jsx puts these before the old routes, so a line here wins
// over an old route with the same path. To take over another old address, add a line; the old page stays for VITE_NEW_UI=0.
import { lazy } from 'react'
import { Navigate, Route, useLocation } from 'react-router-dom'
import ProtectedRoute from '../components/ProtectedRoute'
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

const BuyBatch = lazy(() => import('./pages/BuyBatch'))
const Batch = lazy(() => import('./pages/Batch'))
const BatchAnswers = lazy(() => import('./pages/BatchAnswers'))
const NeedsYou = lazy(() => import('./pages/NeedsYou'))
const SavedAnswers = lazy(() => import('./pages/SavedAnswers'))
const Results = lazy(() => import('./pages/Results'))
const Inbox = lazy(() => import('./pages/Inbox'))
const Health = lazy(() => import('./pages/Health'))
const Subscribed = lazy(() => import('./pages/Subscribed'))

const own = (el) => <ProtectedRoute>{el}</ProtectedRoute>
function Moved() {
    const { pathname, search, hash } = useLocation()
    return <Navigate to={movedTo(pathname) + search + hash} replace />
}

export const newRoutes = [
    <Route key="jobs" path="/jobs" element={<Jobs />} />,
    <Route key="market" path="/market" element={<Market />} />,
    <Route key="market-role" path="/market/:role" element={<Market />} />,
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
    <Route key="subscribed" path="/subscription/success" element={own(<Subscribed />)} />,
    <Route key="profile" path="/profile" element={own(<Profile />)} />,
    <Route key="auth" path="/auth" element={<Login />} />,
    <Route key="welcome" path="/welcome" element={own(<Onboarding />)} />,
    <Route key="welcome-step" path="/welcome/:step" element={own(<Onboarding />)} />,
    <Route key="apply" path="/apply/*" element={<Moved />} />,
    <Route key="optimizer" path="/optimizer" element={<Resume />} />,
]
