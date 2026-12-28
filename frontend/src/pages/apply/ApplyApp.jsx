import { lazy, Suspense, useEffect } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import ProtectedRoute from '../../components/ProtectedRoute'
import { useAutoApplyRealtime } from '../../lib/useAutoApply'
import { AllRolesGate, Skeleton } from './kit'
import HomePage from './HomePage'
import ApplicationsPage from './ApplicationsPage'
import NeedsPage from './NeedsPage'
import WalletPage from './WalletPage'
import MePage from './MePage'
import { MARKET_ENABLED } from '../../lib/marketFlag'
import { Page } from './Shell'

const BatchFlow = lazy(() => import('./BatchFlow'))
const BatchPage = lazy(() => import('./BatchPage'))
const SetupPage = lazy(() => import('./SetupPages').then((m) => ({ default: m.SetupPage })))
const QuestionsPage = lazy(() => import('./SetupPages').then((m) => ({ default: m.QuestionsPage })))
const MarketOverview = lazy(() => import('../market/MarketOverview'))
const MarketRole = lazy(() => import('../market/MarketRole'))

// its own loading state, so the bars stay while the market code arrives
const market = (Body) => <Page><Suspense fallback={<Skeleton rows={6} />}><Body base="/apply/market" /></Suspense></Page>

function Inner({ state }) {
    useAutoApplyRealtime()
    useEffect(() => { document.title = 'Auto Apply | Vloombox' }, [])
    // the field questions are for tech accounts too; everything else needs the roles first
    if (!state.row?.roles?.length) return <Navigate to="/welcome" replace />
    return (
        <Suspense fallback={<div className="vr"><main className="vr-body"><Skeleton rows={6} /></main></div>}>
            <Routes>
                <Route index element={<HomePage state={state} />} />
                <Route path="new" element={<BatchFlow />} />
                <Route path="batch/:id" element={<BatchPage />} />
                <Route path="applications" element={<ApplicationsPage />} />
                <Route path="needs" element={<NeedsPage />} />
                <Route path="wallet" element={<WalletPage />} />
                <Route path="me" element={<MePage state={state} />} />
                {MARKET_ENABLED && <Route path="market" element={market(MarketOverview)} />}
                {MARKET_ENABLED && <Route path="market/:role" element={market(MarketRole)} />}
                <Route path="setup" element={<SetupPage />} />
                <Route path="questions" element={<QuestionsPage />} />
                <Route path="*" element={<Navigate to="/apply" replace />} />
            </Routes>
        </Suspense>
    )
}

export default function ApplyApp() {
    return <AllRolesGate anonymous>{(state) => <ProtectedRoute><Inner state={state} /></ProtectedRoute>}</AllRolesGate>
}
