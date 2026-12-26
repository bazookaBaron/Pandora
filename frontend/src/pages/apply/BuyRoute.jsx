import { lazy } from 'react'
import { useOnboarding } from '../../lib/allRoles'

const BuyPage = lazy(() => import('../autoapply/BuyPage'))
const TechBatch = lazy(() => import('./TechBatch'))

/** /autoapply/buy: today's page, or with the all-roles switch on the same start with the job titles shown first. */
export default function BuyRoute() {
    const q = useOnboarding()
    if (q.isPending && !q.isError) return <div className="loading-screen"><div className="spinner-lg"></div></div>
    return q.data?.enabled ? <TechBatch /> : <BuyPage />
}
