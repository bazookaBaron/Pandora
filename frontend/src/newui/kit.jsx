// Shared pieces of the redesign. docs/NEW-UI.md says when to use which.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { logoSources } from '../lib/companyLogo'
import { errorText } from '../lib/errorText'
import { lockScroll, unlockScroll } from '../lib/scrollLock'
import { Icon } from './icons'

export { Icon, Mark } from './icons'
export { toast } from '../lib/toast'
export { errorText } from '../lib/errorText'
export { groupOf, OFFICE_FIELDS } from './nav'

// ── small state kept in this browser, shared by every component that uses the key ──
const KEY = 'vbn.'
const listeners = new Map()
const seen = new Map() // raw text -> value, so the same text gives the same object
function read(key, fallback) {
    let raw = null
    try { raw = window.localStorage.getItem(KEY + key) } catch { /* blocked */ }
    const old = seen.get(key)
    if (old && old.raw === raw) return old.value
    let value = fallback
    if (raw !== null) try { value = JSON.parse(raw) } catch { /* not ours */ }
    seen.set(key, { raw, value })
    return value
}
export function setStored(key, value) {
    try { value === undefined ? window.localStorage.removeItem(KEY + key) : window.localStorage.setItem(KEY + key, JSON.stringify(value)) } catch { /* blocked */ }
    listeners.get(key)?.forEach((f) => f())
}
export const getStored = (key, fallback = null) => read(key, fallback)
/** const [recent, setRecent] = useStored('jobs.recent', EMPTY). Give a constant as the fallback, not a new [] each time. */
export function useStored(key, fallback = null) {
    const subscribe = useCallback((f) => {
        if (!listeners.has(key)) listeners.set(key, new Set())
        listeners.get(key).add(f)
        const other = (e) => { if (e.key === KEY + key) f() }
        window.addEventListener('storage', other)
        return () => { listeners.get(key).delete(f); window.removeEventListener('storage', other) }
    }, [key])
    const value = useSyncExternalStore(subscribe, () => read(key, fallback))
    return [value, useCallback((v) => setStored(key, v), [key])]
}

// ── page ──
/** The root of every new page. Your CSS starts with .p-<name>. */
export function Page({ name, title, foot = true, className = '', children }) {
    useLayoutEffect(() => {
        document.documentElement.classList.add('nui-page-on')
        return () => document.documentElement.classList.remove('nui-page-on')
    }, [])
    useEffect(() => {
        if (!title) return undefined
        const old = document.title
        document.title = `${title} | Vloombox`
        return () => { document.title = old }
    }, [title])
    return (
        <main className={`nui nui-page p-${name} ${className}`}>
            {children}
            {foot && (
                <footer className="nui-foot">
                    {[['Pricing', '/pricing'], ['Blog', '/blog'], ['Questions', '/faq'], ['Contact', '/contact'], ['About', '/about'], ['Privacy', '/legal/privacy'], ['Terms', '/legal/terms'], ['Refunds', '/refunds']].map(([t, to]) => <Link key={to} to={to}>{t}</Link>)}
                </footer>
            )}
        </main>
    )
}

// ── pop-ups ──
const stack = []
const FOCUS = 'a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex="0"]'
/**
 * Your element on top of the page, with the grey cover, Esc, focus kept inside and given back. You own its shape and motion (className).
 * Render it only while it is open. Anything inside with data-close closes it. scrim={false} leaves the page usable.
 */
export function Layer({ label, className = '', scrim = true, onClose, children, style, onKeyDown }) {
    const ref = useRef(null)
    const close = useRef(onClose)
    useEffect(() => { close.current = onClose })
    useEffect(() => {
        const el = ref.current
        const back = document.activeElement
        const me = {}
        stack.push(me)
        if (scrim) lockScroll()
        if (!el.contains(document.activeElement)) (el.querySelector('[data-focus]') || (!scrim && el.querySelector(FOCUS)) || el).focus({ preventScroll: true })
        const key = (e) => {
            if (stack.at(-1) !== me) return
            if (e.key === 'Escape') { e.stopPropagation(); close.current?.() }
            if (e.key !== 'Tab' || !scrim) return
            const list = [...el.querySelectorAll(FOCUS)].filter((x) => x.offsetParent)
            if (!list.length) return e.preventDefault()
            const at = document.activeElement
            if (e.shiftKey && (at === list[0] || at === el)) { e.preventDefault(); list.at(-1).focus() }
            else if (!e.shiftKey && at === list.at(-1)) { e.preventDefault(); list[0].focus() }
        }
        window.addEventListener('keydown', key, true)
        return () => {
            window.removeEventListener('keydown', key, true)
            stack.splice(stack.indexOf(me), 1)
            if (scrim) unlockScroll()
            // not when the person already moved on to something else
            if (back?.isConnected && (!document.activeElement || document.activeElement === document.body || el.contains(document.activeElement))) back.focus({ preventScroll: true })
        }
    }, [scrim])
    return createPortal(
        <div className="nui nui-layer" onClick={(e) => { if (e.target.closest('[data-close]')) close.current?.() }}>
            {scrim && <div className="nui-scrim" data-close="" />}
            <div ref={ref} className={className} style={style} role="dialog" aria-modal={scrim || undefined} aria-label={label} tabIndex={-1} onKeyDown={onKeyDown}>{children}</div>
        </div>, document.body)
}

/** Ready-made: from below on phones, a small box from 640px. */
export function Sheet({ title, onClose, footer, className = '', children }) {
    return (
        <Layer label={title} className={`nui-sheet ${className}`} onClose={onClose}>
            <header><h2>{title}</h2><button type="button" className="nui-ic" data-close="" aria-label="Close"><Icon name="x" /></button></header>
            <div className="nui-sheet-body">{children}</div>
            {footer && <footer>{footer}</footer>}
        </Layer>
    )
}

/** Hangs under `anchor` (a ref to its button). A click elsewhere, Esc or scrolling the page closes it. */
export function Popover({ anchor, label, onClose, align = 'left', className = '', children }) {
    const [at, setAt] = useState(null)
    const id = useId()
    // placed before the first paint. Never hide it until then: something hidden cannot take the keyboard focus
    useLayoutEffect(() => {
        const place = () => {
            const r = anchor.current?.getBoundingClientRect()
            if (r) setAt({ top: Math.round(r.bottom + 4), ...(align === 'right' ? { right: Math.max(8, Math.round(document.documentElement.clientWidth - r.right)) } : { left: Math.max(8, Math.round(r.left)) }) })
        }
        place()
        window.addEventListener('resize', place)
        return () => window.removeEventListener('resize', place)
    }, [anchor, align])
    useEffect(() => {
        const out = (e) => { if (!anchor.current?.contains(e.target) && !document.getElementById(id)?.contains(e.target)) onClose() }
        document.addEventListener('pointerdown', out)
        return () => document.removeEventListener('pointerdown', out)
    }, [anchor, id, onClose])
    return <Layer label={label} scrim={false} onClose={onClose} className={`nui-pop ${className}`} style={at || undefined}><div id={id}>{children}</div></Layer>
}

// ── small controls ──
/** One of a few: <Seg label="Country" value={c} onChange={setC} options={[['IN', 'India'], ['US', 'US']]} /> */
export function Seg({ label, value, onChange, options, className = '' }) {
    const move = (e) => {
        const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
        if (!d) return
        e.preventDefault()
        const i = (options.findIndex(([v]) => v === value) + d + options.length) % options.length
        onChange(options[i][0])
        e.currentTarget.children[i].focus()
    }
    return (
        <div className={`nui-seg ${className}`} role="radiogroup" aria-label={label} onKeyDown={move}>
            {options.map(([v, t], i) => <button key={v} type="button" role="radio" aria-checked={v === value} tabIndex={v === value || (i === 0 && !options.some(([x]) => x === value)) ? 0 : -1} onClick={() => v !== value && onChange(v)}>{t}</button>)}
        </div>
    )
}

/** Empty and error states. <State title="No jobs found">text</State>, or <State error={err} onRetry={refetch} /> */
export function State({ title, children, error, onRetry }) {
    return (
        <div className="nui-state" role={error ? 'alert' : undefined}>
            <strong>{title || 'This did not load'}</strong>
            {error ? errorText(error) : children}
            {onRetry && <div><button type="button" className="nui-btn is-line" onClick={() => onRetry()}>Try again</button></div>}
        </div>
    )
}

/** Grey bar while loading. */
export const Sk = ({ w = '100%', h = 12, style }) => <span className="nui-sk" aria-hidden="true" style={{ width: w, height: h, ...style }} />

/** Square company icon. The first letter is there from the start and stays when no picture loads; the tile never changes size. */
export function CoLogo({ company, slug, logo, domain, size = 28 }) {
    const src = logoSources({ logo, domain, name: company, slug })
    const key = src.join('|')
    const [failed, setFailed] = useState({ key, n: 0 })
    const n = failed.key === key ? failed.n : 0
    const [shown, setShown] = useState('')
    const pic = src[n]
    return (
        <span className="nui-co" style={{ width: size, height: size }} aria-hidden="true">
            {(String(company || '').match(/[\p{L}\p{N}]/u)?.[0] || '?').toUpperCase()}
            {pic && <img key={pic} className={shown === pic ? 'on' : ''} src={pic} alt="" width={size} height={size} loading="lazy" decoding="async" referrerPolicy="no-referrer" onLoad={() => setShown(pic)} onError={() => setFailed({ key, n: n + 1 })} />}
        </span>
    )
}
