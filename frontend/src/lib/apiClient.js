import { supabase } from './supabase'

// ── Typed API error ─────────────────────────────────────────────────
// Every non-2xx response from the Express API (proxied at /api) is turned
// into one of these. `code` mirrors the JSON `error` string the server
// sends ('auth required' | 'usage_limit' | 'upgrade_required' | …).
// A network failure surfaces as `{ status: 0, code: 'network' }`.
export class ApiError extends Error {
    constructor(message, { status = 0, code = null, feature = null, used = null, limit = null, resetsAt = null, body = null } = {}) {
        super(message || code || 'Request failed')
        this.name = 'ApiError'
        this.status = status
        this.code = code
        this.feature = feature
        this.used = used
        this.limit = limit
        this.resetsAt = resetsAt
        this.body = body
    }
}

// True for the two "you can't do this until you upgrade" shapes.
export function isUsageLimit(err) {
    return err instanceof ApiError && (err.code === 'usage_limit' || err.code === 'upgrade_required')
}

async function getAccessToken() {
    try {
        const { data } = await supabase.auth.getSession()
        return data?.session?.access_token || null
    } catch {
        return null
    }
}

// Shared across concurrent 401s so a burst of stale-token requests triggers a
// single refresh, not one per request. Reset once it settles.
let refreshPromise = null
function refreshSessionOnce() {
    if (!refreshPromise) {
        refreshPromise = supabase.auth.refreshSession()
            .catch((error) => ({ data: { session: null }, error }))
            .finally(() => { refreshPromise = null })
    }
    return refreshPromise
}

// A refresh that failed on the network, with a 5xx or a rate limit says nothing
// about the session: only a definite rejection may sign the user out.
function isTransientRefreshError(error) {
    if (!error) return false
    const status = Number(error.status) || 0
    return status === 0 || status >= 500 || status === 429 || error.name === 'AuthRefreshDiscardedError'
}

// A retried request still 401ing means the session is genuinely dead
// server-side, not a slow client — this used to only fire a UI event
// (SessionExpiredBanner) without ever actually clearing the local session,
// so AuthContext's `session` stayed truthy, ProtectedRoute never
// re-evaluated, and a protected page (e.g. Profile) kept rendering fully —
// stale cached data, editable forms, a clickable Save button — even though
// every one of those actions would now silently 401. Actually signing out
// locally makes AuthContext's SIGNED_OUT handling (clear query cache,
// navigate to /auth) run for real, same as a deliberate logout.
// Deduped so a burst of concurrent 401s doesn't fire signOut() N times.
let signOutInFlight = false

// Routes that require a session (see ProtectedRoute in App.jsx). Everything
// else (home, jobs, market, static + legal pages…) is browsable
// logged-out, so a dead session there must NOT bounce the visitor to /auth.
const PROTECTED_PATHS = ['/profile', '/subscription/success']
export function isProtectedPath(pathname) {
    return PROTECTED_PATHS.some(p => pathname === p || pathname.startsWith(p + '/'))
}

function emitAuthExpired() {
    // Protected pages: prompt the user to sign in again. Public pages: sign out
    // silently and carry on as an anonymous visitor.
    if (typeof window !== 'undefined' && isProtectedPath(window.location.pathname)) {
        window.dispatchEvent(new CustomEvent('auth:expired'))
    }
    if (!signOutInFlight) {
        signOutInFlight = true
        supabase.auth.signOut().finally(() => { signOutInFlight = false })
    }
}

// Default per-attempt timeout. Override per call with opts.timeout (ms);
// 0 disables it. Uploads pass a longer one (see UPLOAD_TIMEOUT_MS).
export const DEFAULT_TIMEOUT_MS = 20_000
export const UPLOAD_TIMEOUT_MS = 90_000

export function isTimeout(err) {
    return err instanceof ApiError && err.code === 'timeout'
}

// ── apiFetch(path, opts) ────────────────────────────────────────────
//   opts: { method, json, formData, headers, signal, timeout }
//   • timeout (ms, default 20 s): aborts a hung request and throws
//     ApiError{ status: 0, code: 'timeout' }. A caller-supplied `signal`
//     aborting still rethrows the AbortError untouched.
//   • Attaches `Authorization: Bearer <supabase token>` when a session exists
//     (still sends without one — the server answers 401).
//   • `json`      → JSON.stringify + Content-Type: application/json
//   • `formData`  → sent as-is (browser sets the multipart boundary)
//   • method defaults to GET, or POST when a body (json/formData) is given.
//   • Returns the parsed JSON body (null for an empty body).
//   • Throws `ApiError` on !res.ok or on a network failure.
export async function apiFetch(path, opts = {}) {
    const { json, formData, headers = {}, signal } = opts
    const timeoutMs = opts.timeout ?? (formData !== undefined ? UPLOAD_TIMEOUT_MS : DEFAULT_TIMEOUT_MS)
    const method = opts.method || (json !== undefined || formData !== undefined ? 'POST' : 'GET')

    let body
    let contentType = null
    if (json !== undefined) {
        body = JSON.stringify(json)
        contentType = 'application/json'
    } else if (formData !== undefined) {
        body = formData
    }

    // One network round-trip with the given bearer token. Returns { res, parsed }
    // or throws an ApiError for a network failure.
    const send = async (token) => {
        const finalHeaders = { ...headers }
        if (token) finalHeaders.Authorization = `Bearer ${token}`
        if (contentType) finalHeaders['Content-Type'] = contentType

        // Own controller per attempt: the timeout aborts it, and an external
        // `signal` is forwarded into it.
        const ctrl = new AbortController()
        let timedOut = false
        const timer = timeoutMs > 0 ? setTimeout(() => { timedOut = true; ctrl.abort() }, timeoutMs) : null
        const forward = () => ctrl.abort()
        if (signal) {
            if (signal.aborted) ctrl.abort()
            else signal.addEventListener('abort', forward, { once: true })
        }

        let res
        let text
        try {
            res = await fetch(path, { method, headers: finalHeaders, body, signal: ctrl.signal, ...(opts.keepalive ? { keepalive: true } : {}) })
            text = await res.text()
        } catch (err) {
            if (timedOut) {
                throw new ApiError('The server took too long to respond. Please try again.', { status: 0, code: 'timeout' })
            }
            if (err && err.name === 'AbortError') throw err
            throw new ApiError('Network request failed — is the API server running?', { status: 0, code: 'network' })
        } finally {
            if (timer) clearTimeout(timer)
            if (signal) signal.removeEventListener('abort', forward)
        }

        let parsed = null
        if (text) {
            try { parsed = JSON.parse(text) } catch { parsed = null }
        }
        return { res, parsed }
    }

    const initialToken = await getAccessToken()
    let { res, parsed } = await send(initialToken)

    // 401 while we *did* send a token → the token is stale/expired (not a
    // never-logged-in call). Refresh once (shared across concurrent 401s) and
    // retry the original request a single time. If it still 401s — or the
    // refresh is rejected / yields the same token — emit a global 'auth:expired'
    // signal so the app can prompt a re-login, then fall through to the throw.
    // A refresh that could not be done (offline, outage) only throws.
    // 'reauth_required' is not that: the server accepted the token and asks for a fresh sign-in, which the page shows itself.
    if (res.status === 401 && initialToken && parsed?.error?.code !== 'reauth_required') {
        const { data, error: refreshError } = await refreshSessionOnce()
        const newToken = data?.session?.access_token || null

        if (newToken && newToken !== initialToken) {
            ;({ res, parsed } = await send(newToken))
        }

        if (res.status === 401 && (newToken || !isTransientRefreshError(refreshError))) emitAuthExpired()
    }

    if (!res.ok) {
        // newer routes answer { error: { code, message } }, older ones { error: 'code' }
        const e = (parsed && parsed.error) || null
        const own = e && typeof e === 'object' ? e : null
        const code = own ? own.code || null : e
        throw new ApiError((own && own.message) || code || `Request failed (${res.status})`, {
            status: res.status,
            code,
            feature: parsed ? parsed.feature ?? null : null,
            used: parsed ? parsed.used ?? null : null,
            limit: parsed ? parsed.limit ?? null : null,
            resetsAt: parsed ? parsed.resetsAt ?? null : null,
            body: parsed,
        })
    }

    return parsed
}
