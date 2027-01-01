import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../contexts/AuthContext'
import { ApiError, apiFetch } from './apiClient'
import { aaKeys } from './useAutoApply'

// Onboarding, job titles and index searches (routes/onboarding.js, routes/titles.js). The server decides whether the
// all-roles experience is on for this user; while it is off nothing here changes the site.

async function call(path, opts) {
    try {
        return await apiFetch(path, opts)
    } catch (err) {
        const e = err instanceof ApiError && err.body && err.body.error
        if (e && typeof e === 'object') throw new ApiError(e.message || e.code || `Request failed (${err.status})`, { status: err.status, code: e.code || null, body: err.body })
        throw err
    }
}
const INLINE = { inlineError: true }
export const fieldErrors = (err) => (err?.body?.error?.fields && typeof err.body.error.fields === 'object' ? err.body.error.fields : {})

export const arKeys = {
    state: (uid) => ['onboarding', 'state', uid || 'anon'],
    matches: ['onboarding', 'matches'],
    questions: ['onboarding', 'questions'],
    titles: ['titles', 'set'],
    search: ['titles', 'search'],
}

// The "off" answer is remembered for this browser session, so with the switch off there is one small request per visit.
const OFF_KEY = 'vb_allroles_off'
const isOff = (uid) => { try { return window.sessionStorage.getItem(OFF_KEY) === (uid || 'anon') } catch { return false } }
const rememberOff = (uid) => { try { window.sessionStorage.setItem(OFF_KEY, uid || 'anon') } catch { /* blocked */ } }
let knownOn = false
/** True once the server said the switch is on for this user (for code outside the new pages). */
export const allRolesKnownOn = () => knownOn

/** { enabled, row, experience, finished, skipped } */
export function useOnboarding({ anonymous = false } = {}) {
    const { user, loading } = useAuth() || {}
    const uid = user?.id || null
    return useQuery({
        queryKey: arKeys.state(uid),
        queryFn: async () => {
            if (isOff(uid)) { knownOn = false; return { enabled: false } }
            const d = await call('/api/onboarding')
            knownOn = !!(d && d.enabled)
            if (!knownOn) rememberOff(uid)
            return knownOn ? d : { enabled: false }
        },
        enabled: !loading && (!!uid || anonymous),
        staleTime: 5 * 60_000,
        gcTime: 60 * 60_000,
    })
}

function useStateMutation(mutationFn, { touches = true } = {}) {
    const qc = useQueryClient()
    const { user } = useAuth()
    return useMutation({
        mutationFn,
        meta: INLINE,
        onSuccess: (d) => {
            if (d && d.enabled) qc.setQueryData(arKeys.state(user?.id), d)
            if (!touches) return
            // onboarding answers feed Auto Apply setup and the title list
            for (const k of [aaKeys.me, aaKeys.answers, arKeys.matches, arKeys.questions, arKeys.titles]) void qc.invalidateQueries({ queryKey: k })
        },
    })
}
export const useSaveStep = () => useStateMutation((body) => call('/api/onboarding', { method: 'PUT', json: body }))
export const useCompleteOnboarding = () => useStateMutation(() => call('/api/onboarding/complete', { method: 'POST' }))
export const useSkipOnboarding = () => useStateMutation(() => call('/api/onboarding/skip', { method: 'POST' }), { touches: false })
export const useSetExperience = () => useStateMutation((experience) => call('/api/onboarding/experience', { method: 'POST', json: { experience } }), { touches: false })

function useSignedIn(key, queryFn, opts = {}) {
    const { user } = useAuth()
    return useQuery({ queryKey: [...key, user?.id], queryFn, ...opts, enabled: !!user?.id && opts.enabled !== false })
}
export const useMatches = (opts) => useSignedIn(arKeys.matches, () => call('/api/onboarding/matches'), { staleTime: 5 * 60_000, ...opts })
export const useFieldQuestions = (opts) => useSignedIn(arKeys.questions, () => call('/api/onboarding/questions'), { staleTime: 60_000, ...opts })

export function useSaveFieldQuestions() {
    const qc = useQueryClient()
    const { user } = useAuth()
    return useMutation({
        mutationFn: (answers) => call('/api/onboarding/questions', { method: 'PUT', json: { answers } }),
        meta: INLINE,
        onSuccess: (d) => {
            qc.setQueryData([...arKeys.questions, user?.id], d)
            void qc.invalidateQueries({ queryKey: aaKeys.answers })
        },
    })
}

// ── titles ─────────────────────────────────────────────────────────
export const useTitleSet = (opts) => useSignedIn(arKeys.titles, () => call('/api/titles', { method: 'POST', timeout: 60_000 }), {
    staleTime: 5 * 60_000, retry: 0,
    // the first answer is instant; a better list may still be on its way
    refetchInterval: (q) => (q.state.data?.pending && q.state.dataUpdateCount < 30 ? 2000 : false),
    ...opts,
})

export function useConfirmTitles() {
    const qc = useQueryClient()
    const { user } = useAuth()
    return useMutation({
        mutationFn: (body) => call('/api/titles', { method: 'PUT', json: body }),
        meta: INLINE,
        onSuccess: async (d) => {
            const key = [...arKeys.titles, user?.id]
            await qc.cancelQueries({ queryKey: key })       // an older poll must not bring the unconfirmed list back
            qc.setQueryData(key, (old) => ({ ...(old || {}), set: d.set, pending: false }))
        },
    })
}

const wait = (ms, signal) => new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')) }, { once: true })
})

/**
 * Ask the job index how many jobs match these titles; resolves once it answered. { status, total, by_title, sample }
 * wide: the whole country, not only the user's cities (a run goes there too when the cities run out).
 */
export function useIndexSearch(titles, { wide = false, enabled = true } = {}) {
    const list = [...new Set(titles || [])].sort()
    return useSignedIn([...arKeys.search, list.join('|'), wide], async ({ signal }) => {
        let s = await call('/api/titles/search', { json: { titles: list, ...(wide ? { wide: true } : {}) }, signal })
        for (let i = 0; s.status === 'queued' && i < 50; i++) {
            await wait(i < 6 ? 500 : 1500, signal)
            s = await call(`/api/titles/search/${s.id}`, { signal })
        }
        if (s.status !== 'done') throw new Error('We could not count the jobs just now.')
        return s
    }, { enabled: enabled && list.length > 0, staleTime: 5 * 60_000, retry: 0 })
}

export function useStartTitledBatch() {
    const qc = useQueryClient()
    return useMutation({
        mutationFn: (body) => call('/api/titles/start', { json: body, timeout: 60_000 }),
        meta: INLINE,
        onSuccess: () => Promise.all([aaKeys.wallet, aaKeys.batches, aaKeys.me].map((queryKey) => qc.invalidateQueries({ queryKey }))),
    })
}

// ── role catalogue: its own chunk, fetched by the pages that show roles ──
export function useRoleCatalog() {
    return useQuery({
        queryKey: ['role-catalog'],
        queryFn: async () => { const m = await import('../../config/roleCatalog.json'); return m.default || m },
        staleTime: Infinity, gcTime: Infinity,
    })
}
