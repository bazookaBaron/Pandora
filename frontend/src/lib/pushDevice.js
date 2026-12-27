// The one push subscription this browser has. Shared by the switch (usePush.js) and sign out (AuthContext.jsx).

// uid -> push switch
export const switches = new Map()

const registration = () => (typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? navigator.serviceWorker.getRegistration('/') : null)

/**
 * Sign out: this device stops getting the account's alerts. `remove(endpoint)` deletes the server's row and needs the
 * session, so call this before signing out. Never throws and never takes longer than `timeoutMs`: sign out must go on
 * without it (offline). The user's choice stays remembered, so signing in again turns alerts back on.
 */
export async function releasePushDevice({ remove, getReg = registration, timeoutMs = 2500 }) {
    let t
    const work = (async () => {
        const reg = await getReg()
        const sub = reg && reg.pushManager ? await reg.pushManager.getSubscription() : null
        if (!sub) return
        // both at once: without the server the browser alone can still stop the alerts
        await Promise.allSettled([remove(sub.endpoint), sub.unsubscribe()])
    })().catch(() => {})
    await Promise.race([work, new Promise((r) => { t = setTimeout(r, timeoutMs) })])
    clearTimeout(t)
}
