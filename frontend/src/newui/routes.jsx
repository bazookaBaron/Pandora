// Addresses of the redesign: one page file each, loaded when opened. App.jsx puts these before the old routes, so a line here wins
// over an old route with the same path. To take over another old address, add a line; the old page stays for VITE_NEW_UI=0.
import { lazy } from 'react'
import { Route } from 'react-router-dom'
import ProtectedRoute from '../components/ProtectedRoute'

const Jobs = lazy(() => import('./pages/Jobs'))
const Market = lazy(() => import('./pages/Market'))
const Contacts = lazy(() => import('./pages/Contacts'))
const AutoApply = lazy(() => import('./pages/AutoApply'))
const Profile = lazy(() => import('./pages/Profile'))
const Login = lazy(() => import('./pages/Login'))
const Practice = lazy(() => import('./pages/Practice'))
const Dsa = lazy(() => import('./pages/Dsa'))
const Design = lazy(() => import('./pages/Design'))
const Interview = lazy(() => import('./pages/Interview'))
const Referrals = lazy(() => import('./pages/Referrals'))
const Resume = lazy(() => import('./pages/Resume'))

const own = (el) => <ProtectedRoute>{el}</ProtectedRoute>

export const newRoutes = [
    <Route key="jobs" path="/jobs" element={<Jobs />} />,
    <Route key="market" path="/market" element={<Market />} />,
    <Route key="market-role" path="/market/:role" element={<Market />} />,
    <Route key="contacts" path="/contacts" element={<Contacts />} />,
    <Route key="auto" path="/autoapply" element={own(<AutoApply />)} />,
    <Route key="profile" path="/profile" element={own(<Profile />)} />,
    <Route key="auth" path="/auth" element={<Login />} />,
    <Route key="prepare" path="/prepare" element={<Practice />} />,
    <Route key="dsa" path="/dsa" element={<Dsa />} />,
    <Route key="lld" path="/lld" element={<Design kind="lld" />} />,
    <Route key="hld" path="/hld" element={<Design kind="hld" />} />,
    <Route key="interview" path="/interview" element={<Interview />} />,
    <Route key="referrals" path="/referrals" element={<Referrals />} />,
    <Route key="optimizer" path="/optimizer" element={<Resume />} />,
]
