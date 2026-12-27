import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { createPushSwitch } from './pushSwitch'
import { switches } from './pushDevice'
import { fetchPushKey, pushSubscribe, pushUnsubscribe } from './useAutoApply'

// Web push for Auto Apply. Status: 'unsupported' | 'unavailable' (server has no VAPID keys) | 'denied' | 'off' | 'on'.
// Every place that shows the switch shares one state per signed-in user.

const supported = () =>
    typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

function keyToUint8(b64) {
    const pad = '='.repeat((4 - (b64.length % 4)) % 4)
    const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
    return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

function switchFor(uid) {
    if (!switches.has(uid)) {
        const k = `aa-push:${uid}`
        switches.set(uid, createPushSwitch({
            permission: () => Notification.permission,
            askPermission: () => Notification.requestPermission(),
            fetchKey: fetchPushKey,
            getSub: async () => {
                const reg = await navigator.serviceWorker.getRegistration('/')
                return reg ? reg.pushManager.getSubscription() : null
            },
            subscribe: async (key) => {
                if (!(await navigator.serviceWorker.getRegistration('/'))) await navigator.serviceWorker.register('/sw.js', { scope: '/' })
                const reg = await navigator.serviceWorker.ready
                return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToUint8(key) })
            },
            save: (sub) => pushSubscribe(sub.toJSON()),
            remove: pushUnsubscribe,
            memory: {
                get: () => { try { return localStorage.getItem(k) } catch { return null } },
                set: (v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k) } catch { /* private mode */ } },
            },
        }))
    }
    return switches.get(uid)
}

const UNSUPPORTED = { status: 'unsupported', error: null }
const noop = () => () => {}

export function usePush() {
    const { user } = useAuth()
    const uid = user?.id
    const sw = uid && supported() ? switchFor(uid) : null
    const state = useSyncExternalStore(sw ? sw.subscribe : noop, sw ? sw.get : () => UNSUPPORTED)
    useEffect(() => { if (sw) sw.start() }, [sw])
    const toggle = useCallback(() => { if (sw) sw.toggle() }, [sw])
    return { ...state, toggle }
}
