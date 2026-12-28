import { lazy, Suspense, useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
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
import { marketPages, warmMarket } from '../../lib/useMarket'
import { LeadsTab, ResumeTab, ToolsPage } from './ToolsPage'

const BatchFlow = lazy(() => import('./BatchFlow'))
const BatchPage = lazy(() => import('./BatchPage'))
const SetupPage = lazy(() => import('./SetupPages').then((m) => ({ default: m.SetupPage })))
const QuestionsPage = lazy(() => import('./SetupPages').then((m) => ({ default: m.QuestionsPage })))
const MarketOverview = lazy(marketPages.overview)
const MarketRole = lazy(marketPages.role)

// its own loading state, so the bars stay while the market code arrives
const market = (Body) => <ToolsPage tab="market"><Body base="/apply/market" /></ToolsPage>

function Inner({ state }) {
    useAutoApplyRealtime()
    const queryClient = useQueryClient()
    // the market tab opens at once: its code and numbers arrive while the user reads the first page
    useEffect(() => {
        if (!MARKET_ENABLED) return undefined
        const t = setTimeout(() => warmMarket(queryClient), 1500)
        return () => clearTimeout(t)
    }, [queryClient])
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
                {MARKET_ENABLED && <Route path="leads" element={<ToolsPage tab="leads"><LeadsTab /></ToolsPage>} />}
                {MARKET_ENABLED && <Route path="resume" element={<ToolsPage tab="resume"><ResumeTab /></ToolsPage>} />}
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
