// The notifications switch, without React or browser globals (see usePush.js for the wiring).
// It flips the moment it is tapped; the browser and server work runs behind it. The choice is remembered on the device
// ('pending' until the server has it), so a page closed half way is finished the next time the site opens.

const withTimeout = (p, ms) => {
    let t
    return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('This is taking too long. Please try again.')), ms) })])
        .finally(() => clearTimeout(t))
}

/**
 * deps: permission() -> 'default' | 'granted' | 'denied'; askPermission(); fetchKey() -> { enabled, key };
 *       getSub(); subscribe(key) -> subscription; save(sub); remove(endpoint); memory: { get, set } ('pending' | 'on' | 'off' | null)
 */
export function createPushSwitch({ permission, askPermission, fetchKey, getSub, subscribe, save, remove, memory, timeoutMs = 45_000 }) {
    const listeners = new Set()
    let state = { status: permission() === 'denied' ? 'denied' : permission() === 'granted' && ['on', 'pending'].includes(memory.get()) ? 'on' : 'off', error: null }
    const set = (status, error = null) => {
        if (state.status === status && state.error === error) return
        state = { status, error }
        listeners.forEach((f) => f())
    }
    let want = null          // what the user chose last
    let running = null
    let started = false

    async function apply(on) {
        if (on) {
            const { enabled, key } = await fetchKey()
            if (!enabled || !key) { memory.set(null); want = null; set('unavailable'); return }
            await save((await getSub()) || (await subscribe(key)))
        } else {
            const sub = await getSub()
            if (sub) {
                await remove(sub.endpoint)
                await sub.unsubscribe()
            }
        }
    }

    // One change at a time; a tap while one is running is applied after it.
    function run({ quiet = false } = {}) {
        if (running) return running
        running = (async () => {
            while (want !== null) {
                const on = want
                try {
                    await withTimeout(apply(on), timeoutMs)
                    if (want === on) { memory.set(on ? 'on' : 'off'); want = null }
                } catch (e) {
                    if (want !== on) continue
                    want = null
                    const owned = e?.code === 'endpoint_owned'
                    if (quiet && !owned) {
                        // on page open: keep the remembered choice, the next open tries again
                        if (memory.get() !== 'on') set('off')
                    } else {
                        memory.set(on ? null : 'on')
                        set(on ? 'off' : 'on', e)
                    }
                }
            }
        })().finally(() => { running = null; if (want !== null) return run() })
        return running
    }

    return {
        get: () => state,
        subscribe: (f) => { listeners.add(f); return () => listeners.delete(f) },

        /** Once per page load: finish what an earlier visit could not, and repair a lost server row. */
        async start() {
            if (started) return
            started = true
            try {
                const { enabled } = await fetchKey()
                if (!enabled) { set('unavailable'); return }
            } catch { /* offline: the switch still works from memory */ }
            if (want !== null || running) return
            const mem = memory.get()
            if (permission() !== 'granted') { if (mem) memory.set(null); set(permission() === 'denied' ? 'denied' : 'off'); return }
            const sub = await getSub().catch(() => null)
            if (want !== null || running) return
            if (mem === 'off') { if (sub) { want = false; await run({ quiet: true }) } return }
            if (!sub && !mem) return
            want = true
            set('on')
            await run({ quiet: true })
        },

        /** Must be called straight from the tap: browsers only show the permission question then. */
        async toggle() {
            const on = state.status !== 'on'
            if (on) {
                const asked = permission() === 'default' ? askPermission() : null
                memory.set('pending')
                set('on')
                if (asked) {
                    want = null
                    const p = await asked
                    if (state.status !== 'on') return
                    if (p !== 'granted') { memory.set(null); set(p === 'denied' ? 'denied' : 'off'); return }
                } else if (permission() === 'denied') { memory.set(null); set('denied'); return }
            } else {
                memory.set('off')
                set('off')
            }
            want = on
            await run()
        },
    }
}
