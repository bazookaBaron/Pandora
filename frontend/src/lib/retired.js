// Addresses of the removed interview prep and referral pages -> where they go now. Pure, no imports: server.js answers them
// with a 301 and App.jsx does the same for links inside the app. Tested in test/retired.test.mjs.
const GONE = /^\/(prepare|dsa|lld|hld|interview|questions|referrals)(\/|$)/i
const OLD_TABS = /^(progress|practice|referrals?|company)$/i
const NAME = /^[\p{L}\p{N} &.,'()_+-]{1,80}$/u
const TAG = /^[\w.-]{1,100}$/

/** "Goldman Sachs" -> "goldman-sachs", the value of the company filter on /jobs. Anything that is not a name is null. */
function companySlug(raw) {
    let name
    try { name = decodeURIComponent(String(raw ?? '')) } catch { return null }
    if (!NAME.test(name)) return null
    return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || null
}

/** New address of an old one, or null when the address is not retired. `newUi`: /jobs exists (VITE_NEW_UI=1); without it everything goes to "/". */
export function retiredTo(pathname, search = '', { newUi = false } = {}) {
    const path = String(pathname || '/').replace(/\/+$/, '') || '/'
    const q = new URLSearchParams(search)
    if (/^\/profile$/i.test(path)) return OLD_TABS.test(q.get('tab') || '') ? '/profile' : null
    const tab = /^\/profile\/([^/]+)/i.exec(path)
    if (tab) return OLD_TABS.test(tab[1]) ? '/profile' : null
    if (/^\/legal\/guidelines$/i.test(path)) return '/legal/terms' // rules of the referral board
    if (!GONE.test(path)) return null
    const keep = new URLSearchParams()
    const page = /^\/dsa\/company\/([^/]+)/i.exec(path)
    const company = newUi ? companySlug(page ? page[1] : q.get('company')) : null
    if (company) keep.set('company', company)
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) if (TAG.test(q.get(k) || '')) keep.set(k, q.get(k))
    const rest = keep.toString()
    return (newUi ? '/jobs' : '/') + (rest ? `?${rest}` : '')
}

/** APIs of the removed features: they answer 410. */
export const isRetiredApi = (path) => /^\/api\/(catalog|hld|referrals|referral-companies|run|ai\/explain|stats\/overview|profiles\/companies|profile\/company)(\/|$)/i.test(path || '')
