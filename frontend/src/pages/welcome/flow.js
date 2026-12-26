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

/** Where a finished user goes: straight to Auto Apply, or (tech) the page with the two ways to start. */
export const finishedPath = (state) => (state?.experience === 'all' ? '/apply' : START)

/** Where /welcome continues. */
export function resumePath(state) {
    if (state?.finished) return finishedPath(state)
    return stepPath(openStep(state?.row))
}

/** A step opened directly: null = show it, else the path to go to instead. */
export function guardStep(param, state) {
    if (param === 'start') return state?.finished && state.experience !== 'all' ? null : resumePath(state)
    const n = Number(param)
    if (!Number.isInteger(n) || n < 1 || n > STEPS) return resumePath(state)
    return n > openStep(state?.row) ? stepPath(openStep(state?.row)) : null
}

const NEW_ACCOUNT_MS = 14 * 24 * 3600 * 1000
// pages where nothing may interrupt
const QUIET = /^\/(auth|terms|privacy|refunds|contact|legal|subscription|welcome|apply|preview|pricing)(\/|$)|^\/autoapply\/(buy|batches)/

/**
 * What to do on a page view with the switch on: 'welcome' (a new account answers the questions first, there is no way
 * around them), 'prompt' (one dismissible line for accounts from before the questions) or null.
 */
export function firstRun({ pathname, createdAt, state, promptDismissed, now = Date.now() }) {
    if (!state?.enabled || state.finished || QUIET.test(pathname)) return null
    const t = Date.parse(createdAt || '')
    if (Number.isFinite(t) && now - t < NEW_ACCOUNT_MS) return 'welcome'
    return promptDismissed ? null : 'prompt'
}
