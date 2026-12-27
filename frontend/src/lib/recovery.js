// "Forgot password?" link. Supabase sends the user to /auth#access_token=...&type=recovery, signs them in and removes the
// hash, so the page can load after the PASSWORD_RECOVERY event is already gone. supabase.js therefore notes the link before
// the client starts, and the note survives a reload of the tab. /auth shows the new-password form while it is set.
const KEY = 'vb_recovery'
const MAX_AGE_MS = 60 * 60 * 1000

/** Is this the address of a password-reset link (hash or query)? A failed link carries error=... instead. */
export function isRecoveryUrl(loc) {
    return [loc?.hash, loc?.search].some((part) => {
        const q = new URLSearchParams(String(part || '').replace(/^[#?]/, ''))
        return q.get('type') === 'recovery' && !q.get('error') && !q.get('error_code')
    })
}

export function createRecovery({ store, now = () => Date.now() }) {
    const listeners = new Set()
    const read = () => {
        try { const at = Number(store.getItem(KEY)); return at > 0 && now() - at < MAX_AGE_MS } catch { return false }
    }
    let on = read()
    const set = (v) => {
        try { if (v) store.setItem(KEY, String(now())); else store.removeItem(KEY) } catch { /* storage blocked: memory only */ }
        if (on === v) return
        on = v
        listeners.forEach((f) => f())
    }
    return {
        pending: () => on,
        start: () => set(true),
        clear: () => set(false),
        subscribe: (f) => { listeners.add(f); return () => listeners.delete(f) },
        noteUrl: (loc) => { if (isRecoveryUrl(loc)) set(true) },
    }
}

const tab = () => { try { return window.sessionStorage } catch { return null } }
export const recovery = createRecovery({ store: tab() })
