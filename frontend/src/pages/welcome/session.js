// Per-session and per-account marks for the first-run redirect and the prompt. Storage may be blocked.
const SENT = 'vb_welcome_sent'
const SKIPPED = 'vb_welcome_skipped'
const get = (k) => { try { return window.sessionStorage.getItem(k) === '1' } catch { return false } }
const set = (k) => { try { window.sessionStorage.setItem(k, '1') } catch { /* blocked */ } }
export const wasSent = () => get(SENT)
export const markSent = () => set(SENT)
export const wasSkipped = () => get(SKIPPED)
export const markSkipped = () => set(SKIPPED)
export const promptKeyFor = (uid) => `vb_welcome_prompt_v1:${uid}`
