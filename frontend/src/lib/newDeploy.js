// A tab left open keeps the code it started with. It asks now and then which build is live and, when there is a new one, loads it
// on the next page change: the visitor sees a page load where a page load is expected. Never in a form or a payment.
import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { mayReload, noteReload } from './chunkReload'
import { entryOf, mayUpdate } from './newDeployRules'

const EVERY_MS = 10 * 60_000
const TRIED = 'vb:new-deploy'
const tried = () => { try { return window.sessionStorage.getItem(TRIED) } catch { return null } }
const note = (v) => { try { window.sessionStorage.setItem(TRIED, v); return true } catch { return false } }
const SEARCH = '[type=search],[role=combobox],[role=searchbox]'
const visible = (el) => !!el && window.getComputedStyle(el).display !== 'none'

export function useNewDeploy(queryClient) {
    const { pathname } = useLocation()
    const mine = useRef(undefined)
    if (mine.current === undefined) mine.current = entryOf([...document.querySelectorAll('script[src]')].map((s) => s.outerHTML).join(''))
    const at = useRef({ path: pathname, asked: 0, latest: null, typed: false })

    const ask = useRef(() => {
        const s = at.current
        if (!mine.current || Date.now() - s.asked < EVERY_MS) return
        s.asked = Date.now()
        fetch('/api/version', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (d?.version) s.latest = d.version }).catch(() => { /* offline: next time */ })
    })

    useEffect(() => {
        if (!mine.current) return undefined // development
        at.current.asked = Date.now() // just loaded, so up to date
        const onShow = () => { if (document.visibilityState === 'visible') ask.current() }
        const onInput = (e) => { if (!e.target.matches?.(SEARCH)) at.current.typed = true }
        document.addEventListener('visibilitychange', onShow)
        document.addEventListener('input', onInput, true)
        return () => { document.removeEventListener('visibilitychange', onShow); document.removeEventListener('input', onInput, true) }
    }, [])

    useEffect(() => {
        const s = at.current
        const from = s.path
        if (from === pathname) return
        const busy = s.typed || queryClient.isMutating() > 0 || !!document.querySelector('[role=dialog]') || visible(document.querySelector('.razorpay-container'))
        s.path = pathname
        s.typed = false
        // the address is already the new one: a reload opens the page that was asked for
        if (mayUpdate({ mine: mine.current, latest: s.latest, tried: tried(), from, to: pathname, busy }) && mayReload() && note(s.latest) && noteReload()) window.location.reload()
        else ask.current()
    }, [pathname, queryClient])
}
