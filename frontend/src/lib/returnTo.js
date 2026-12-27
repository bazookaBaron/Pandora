// Where to go after signing in. The page a signed-out visitor wanted is carried in /auth?next=..., and kept in this tab's
// session storage while they are at Google. App's StartPage reads it once the user is back on "/".
const KEY = 'vb_return_to'
const MAX_AGE_MS = 60 * 60 * 1000

/** Only a page of this site: "/path?query#hash". Anything else (another host, a scheme, "/auth" itself) is null. */
export function safeReturnTo(raw) {
    const s = typeof raw === 'string' ? raw : ''
    // eslint-disable-next-line no-control-regex
    if (!s.startsWith('/') || s.length > 1000 || /[\\\u0000-\u0020\u007f]/.test(s)) return null
    let u
    try { u = new URL(s, 'https://site.invalid') } catch { return null }
    if (u.origin !== 'https://site.invalid' || s.startsWith('//') || u.pathname.startsWith('//')) return null
    if (u.pathname === '/' || /^\/auth(\/|$)/.test(u.pathname)) return null
    return u.pathname + u.search + u.hash
}

// A deliberate "Sign out" must not remember the page: the next person may be someone else.
let leaving = false
export const setLeaving = (v) => { leaving = !!v }

/** The sign-in link for a page: "/auth?next=%2Fautoapply%2Finbox" (or plain "/auth"). Takes a router/window location. */
export function authPathFor(loc) {
    const to = !leaving && loc ? safeReturnTo(`${loc.pathname || ''}${loc.search || ''}${loc.hash || ''}`) : null
    return to ? `/auth?next=${encodeURIComponent(to)}` : '/auth'
}

const tab = () => { try { return window.sessionStorage } catch { return null } }

/** Called by the sign-in page; no (valid) page clears an older one. */
export function rememberReturnTo(raw, { store = tab(), now = Date.now() } = {}) {
    const to = safeReturnTo(raw)
    try { if (to) store.setItem(KEY, JSON.stringify({ to, at: now })); else store.removeItem(KEY) } catch { /* storage blocked */ }
    return to
}
export function peekReturnTo({ store = tab(), now = Date.now() } = {}) {
    try {
        const v = JSON.parse(store.getItem(KEY) || 'null')
        return v && now - v.at >= 0 && now - v.at < MAX_AGE_MS ? safeReturnTo(v.to) : null
    } catch { return null }
}
export function forgetReturnTo({ store = tab() } = {}) { try { store.removeItem(KEY) } catch { /* storage blocked */ } }
