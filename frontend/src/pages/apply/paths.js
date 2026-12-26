// Route rules of the all-roles pages. Pure, tested in tests/allRolesClient.test.js.
export const TABS = [
    { id: 'home', to: '/apply', label: 'Home' },
    { id: 'applications', to: '/apply/applications', label: 'Applications' },
    { id: 'wallet', to: '/apply/wallet', label: 'Wallet' },
    { id: 'me', to: '/apply/me', label: 'Profile' },
]
/** The pages that draw their own top bar and tabs: the site's footer, tab bar and first-visit picker stay away. */
export const hasOwnChrome = (pathname) => /^\/(welcome|apply|preview)(\/|$)/.test(pathname || '')
export function activeTab(pathname) {
    const p = String(pathname || '').replace(/\/+$/, '')
    if (/^\/apply\/(applications|needs)/.test(p)) return 'applications'
    if (/^\/apply\/wallet/.test(p)) return 'wallet'
    if (/^\/apply\/(me|setup|questions)/.test(p)) return 'me'
    return 'home'
}
/** Where a signed-in user of the all-roles experience lands instead of the old start pages. */
export const homeFor = (pathname, state) => (state?.enabled && state.experience === 'all' && (pathname === '/' || pathname === '/autoapply') ? '/apply' : null)

export const SIZES = [25, 50, 100]
export const sizeOf = (v) => (SIZES.includes(Number(v)) ? Number(v) : 25)
/** What one batch costs against the wallet. All in paise. */
export function batchCost({ size, ratePaise, balancePaise = 0, minStartPaise = 0 }) {
    const cost = Math.max(0, size) * Math.max(0, ratePaise || 0)
    const add = Math.max(0, cost - Math.max(0, balancePaise))
    return { cost, add, canStart: balancePaise >= Math.max(minStartPaise, ratePaise || 0) }
}
