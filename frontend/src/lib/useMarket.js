import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ApiError } from './apiClient'
import { COUNTRIES, SCOPES } from '../../lib/marketMath.js'

// Public numbers: a plain request, so it starts before the sign-in check is done and the browser may cache it.
async function get(path) {
    let res
    try { res = await fetch(path, { signal: AbortSignal.timeout?.(20_000) }) } catch { throw new ApiError('Network request failed', { status: 0, code: 'network' }) }
    const body = await res.json().catch(() => null)
    if (!res.ok || !body) throw new ApiError(body?.error?.message || `Request failed (${res.status})`, { status: res.status, code: body?.error?.code || null, body })
    return body
}

// ── the last answer stays on this device, so the next visit draws at once and refreshes behind it
const WEEK_MS = 7 * 86_400_000
const storeKey = (country, scope) => `vb_market_1_${country}_${scope}`
function remembered(country, scope) {
    try {
        const v = JSON.parse(window.localStorage.getItem(storeKey(country, scope)))
        return v?.data?.ready && Date.now() - v.at < WEEK_MS ? v : null
    } catch { return null }
}
function remember(country, scope, data) {
    try { if (data.ready && !data.sample) window.localStorage.setItem(storeKey(country, scope), JSON.stringify({ at: Date.now(), data })) } catch { /* full or blocked */ }
}

const opts = { staleTime: 10 * 60_000, gcTime: 30 * 60_000, retry: (n, e) => n < 1 && e?.status !== 404 }
function overviewQuery(country, scope) {
    const old = country ? remembered(country, scope) : null
    return {
        ...opts, queryKey: ['market', 'overview', country, scope],
        queryFn: async () => { const d = await get(`/api/market/overview?country=${country}&scope=${scope}`); remember(country, scope, d); return d },
        ...(old ? { initialData: old.data, initialDataUpdatedAt: old.at } : {}),
    }
}
export const useMarketOverview = (country, scope) => useQuery({
    ...overviewQuery(country, scope), enabled: !!country,
    // another country while it loads is fine (it says which one); all jobs in the place of tech jobs is not
    placeholderData: (prev) => (prev?.scope === scope ? keepPreviousData(prev) : undefined),
})
export const useMarketRole = (slug, country) => useQuery({
    ...opts, queryKey: ['market', 'role', slug, country], enabled: !!country,
    queryFn: () => get(`/api/market/role/${encodeURIComponent(slug)}?country=${country}`),
})

// ── what this visitor saw last time: country and whether only tech jobs are shown
const VIEW_KEY = 'vb_market_view'
export function lastView() {
    try {
        const v = JSON.parse(window.localStorage.getItem(VIEW_KEY))
        return COUNTRIES.includes(v?.country) && SCOPES.includes(v?.scope) ? v : null
    } catch { return null }
}
export function rememberView(view) { try { window.localStorage.setItem(VIEW_KEY, JSON.stringify(view)) } catch { /* blocked */ } }

export const marketPages = {
    overview: () => import('../pages/market/MarketOverview'),
    role: () => import('../pages/market/MarketRole'),
    site: () => import('../pages/market/PublicMarket'),
}
const signedOut = () => { try { return !Object.keys(window.localStorage).some((k) => /^sb-.*-auth-token/.test(k)) } catch { return false } }
/** Code and numbers of the overview, fetched side by side before the page asks for them. newUi: its page brings its own code and always shows all jobs. */
export function warmMarket(queryClient, asked, newUi = false) {
    if (!newUi) marketPages.overview().catch(() => {})
    const v = lastView() || (signedOut() ? { country: 'US', scope: 'all' } : null)
    if (!v) return
    const country = COUNTRIES.includes(asked) ? asked : v.country
    queryClient.prefetchQuery(overviewQuery(country, newUi ? 'all' : v.scope))
}
