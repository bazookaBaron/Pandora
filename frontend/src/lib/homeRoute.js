// Which start page this account had last time, so an all-roles user does not see the jobs page flash first.
const key = (uid) => `vb_experience:${uid}`
export function rememberedExperience(uid) { try { return uid ? window.localStorage.getItem(key(uid)) : null } catch { return null } }
export function rememberExperience(uid, v) { try { if (uid) { if (v) window.localStorage.setItem(key(uid), v); else window.localStorage.removeItem(key(uid)) } } catch { /* blocked */ } }
