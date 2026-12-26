// Onboarding navigation rules. Pure, so refresh / Back / deep links are testable.
export const STEPS = 5
export const START = '/welcome/start'
export const stepPath = (n) => `/welcome/${n}`

/** First step without an answer; 5 = only the resume is left. Mirrors nextOpenStep() on the server. */
export function openStep(row) {
    if (!row || !row.goal) return 1
    if (!row.field_id) return 2
    if (!(row.roles || []).length) return 3
    if (!row.years || !row.country) return 4
    return 5
}

/** Where /welcome continues. */
export function resumePath(state) {
    if (state?.finished) return START
    return stepPath(openStep(state?.row))
}

/** A step opened directly: null = show it, else the path to go to instead. */
export function guardStep(param, state) {
    if (param === 'start') return state?.finished ? null : resumePath(state)
    const n = Number(param)
    if (!Number.isInteger(n) || n < 1 || n > STEPS) return resumePath(state)
    return n > openStep(state?.row) ? stepPath(openStep(state?.row)) : null
}

const NEW_ACCOUNT_MS = 14 * 24 * 3600 * 1000
// pages where nothing may interrupt
const QUIET = /^\/(auth|terms|privacy|refunds|contact|legal|subscription|welcome|apply|preview|pricing)(\/|$)|^\/autoapply\/(buy|batches)/

/**
 * What to do on a page view with the switch on: 'welcome' (send there, once per session), 'prompt' (one dismissible
 * line) or null.
 */
export function firstRun({ pathname, createdAt, state, sentThisSession, skippedThisSession, promptDismissed, now = Date.now() }) {
    if (!state?.enabled || state.finished || QUIET.test(pathname)) return null
    const t = Date.parse(createdAt || '')
    const isNew = Number.isFinite(t) && now - t < NEW_ACCOUNT_MS
    if (isNew && !state.row?.skipped_at && !sentThisSession) return 'welcome'
    if (promptDismissed || skippedThisSession) return null
    return 'prompt'
}
