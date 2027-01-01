// Who is sent to the first questions (/welcome). Small and alone: App.jsx loads it on every page.
const key = (uid) => `vbn.welcome.${uid}`
const wasShown = (uid) => { try { return !!window.localStorage.getItem(key(uid)) } catch { return false } }
export const markShown = (uid) => { try { window.localStorage.setItem(key(uid), '1') } catch { /* blocked */ } }
/** Signed in, switched on, not finished, not skipped, and not shown before in this browser: once, from "/". */
export const needsOnboarding = (uid, state, shown = wasShown) => !!(uid && state?.enabled && !state.finished && !state.skipped && !shown(uid))
/** Where "/" leads someone signed in: the page asked for before signing in, for a new account too (the questions come the next time it opens "/"). */
export const firstPage = (ask, wanted) => wanted || (ask ? '/welcome' : '/jobs')
