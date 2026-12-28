// Route rules of the all-roles pages. Pure, tested in tests/allRolesClient.test.js.
import { MARKET_ENABLED } from '../../lib/marketFlag.js'

/** With the market pages on, Tools takes the Wallet tab's place: the wallet sits top right and in Profile. */
export const tabsFor = (market) => [
    { id: 'home', to: '/apply', label: 'Home' },
    { id: 'applications', to: '/apply/applications', label: 'Applications' },
    market ? { id: 'tools', to: '/apply/market', label: 'Tools' } : { id: 'wallet', to: '/apply/wallet', label: 'Wallet' },
    { id: 'me', to: '/apply/me', label: 'Profile' },
]
export const TABS = tabsFor(MARKET_ENABLED)
/** The tabs inside Tools. */
export const TOOL_TABS = [
    { id: 'market', to: '/apply/market', label: 'Job Market' },
    { id: 'leads', to: '/apply/leads', label: 'Leads' },
    { id: 'resume', to: '/apply/resume', label: 'Resume Optimizer' },
]
/** The pages that draw their own top bar and tabs: the site's footer, tab bar and first-visit picker stay away. */
export const hasOwnChrome = (pathname) => /^\/(welcome|apply|preview)(\/|$)/.test(pathname || '')
export function activeTab(pathname, opts) {
    const market = opts?.market ?? MARKET_ENABLED
    const p = String(pathname || '').replace(/\/+$/, '')
    if (/^\/apply\/(applications|needs)/.test(p)) return 'applications'
    if (market && /^\/apply\/(market|leads|resume)(\/|$)/.test(p)) return 'tools'
    if (/^\/apply\/wallet/.test(p)) return market ? 'me' : 'wallet'
    if (/^\/apply\/(me|setup|questions)/.test(p)) return 'me'
    return 'home'
}
/** Where a signed-in user of the all-roles experience lands instead of the old start pages. */
export const homeFor = (pathname, state) => (state?.enabled && state.experience === 'all' && (pathname === '/' || pathname === '/autoapply') ? '/apply' : null)

export const MIN_SIZE = 1
export const MAX_SIZE = 100
export const sizeOf = (v) => { const n = Number(v); return Number.isInteger(n) && n >= MIN_SIZE && n <= MAX_SIZE ? n : 25 }
/** What a number of applications costs against the wallet, and what to add: never less than the smallest top-up. All in paise. */
export function batchCost({ size, ratePaise, balancePaise = 0, minStartPaise = 0, minTopupPaise = 0 }) {
    const cost = Math.max(0, size) * Math.max(0, ratePaise || 0)
    const short = Math.max(0, cost - Math.max(0, balancePaise))
    return { cost, add: short > 0 ? Math.max(short, minTopupPaise || 0) : 0, canStart: balancePaise >= Math.max(minStartPaise, ratePaise || 0) }
}

/** A better title list arrived while the user looks at the first one: keep every row and tick, add the new names. */
export function mergeTitles(cur, next, max = 25) {
    const seen = new Set(cur.map((x) => x.t.toLowerCase()))
    const extra = next.filter((x) => !seen.has(x.t.toLowerCase()))
    return extra.length && cur.length < max ? [...cur, ...extra].slice(0, max) : cur
}
/** All titles we may search: the ticked ones, and the close ones as a reserve. */
export const reachTitles = (list) => list.filter((x) => x.on || x.kind === 'close').map((x) => x.t)
