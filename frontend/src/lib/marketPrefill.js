// The role picked on a market page, carried to the job title step (also through sign-in and setup). Short lived.
const KEY = 'vb_market_role'
const MAX_AGE_MS = 30 * 60_000
const tab = () => { try { return window.sessionStorage } catch { return null } }

export function rememberRole(role, { store = tab(), now = Date.now() } = {}) {
    try { store.setItem(KEY, JSON.stringify({ role, at: now })) } catch { /* storage blocked */ }
}
export function pickedRole({ store = tab(), now = Date.now() } = {}) {
    try {
        const v = JSON.parse(store.getItem(KEY) || 'null')
        return v && typeof v.role === 'string' && now - v.at >= 0 && now - v.at < MAX_AGE_MS ? v.role : null
    } catch { return null }
}
export function forgetRole({ store = tab() } = {}) { try { store.removeItem(KEY) } catch { /* storage blocked */ } }

/** The title list with the picked role first and ticked, every other title unticked. */
export function withPickedRole(titles, role, max = 25) {
    if (!role) return titles
    const rest = titles.filter((x) => x.t.toLowerCase() !== role.toLowerCase()).map((x) => ({ ...x, on: false }))
    return [{ t: role, kind: 'same', on: true }, ...rest].slice(0, max)
}
