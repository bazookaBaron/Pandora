// Not rebuilt yet (demo: design/v3/pages/market.js). Rules go in Market.css.
import { lazy } from 'react'
import { MARKET_ENABLED } from '../../lib/marketFlag'
import { Page, State } from '../kit'

const Old = lazy(() => import('../../lib/useMarket').then((m) => m.marketPages.site()))
export default function Market() {
    if (MARKET_ENABLED) return <Old />
    return <Page name="market" title="Job market"><State title="Market is coming soon" /></Page>
}
