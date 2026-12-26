import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react'
import { errorText } from '../../lib/errorText'
import { useOnboarding } from '../../lib/allRoles'
import './allroles.css'

// Shared parts of the welcome steps, the all-roles app and the landing preview.

const subscribeOnline = (cb) => {
    window.addEventListener('online', cb); window.addEventListener('offline', cb)
    return () => { window.removeEventListener('online', cb); window.removeEventListener('offline', cb) }
}
export const useOnline = () => useSyncExternalStore(subscribeOnline, () => navigator.onLine !== false, () => true)

export function OfflineNote() {
    return useOnline() ? null : <p className="vr-note" role="status">You are offline. What you see may be out of date, and changes will not be saved.</p>
}

/** Full-screen pages (welcome, batch start) take the space of the tab bar too. */
export function useFullScreen(on = true) {
    useLayoutEffect(() => {
        if (!on) return undefined
        document.documentElement.classList.add('vr-full')
        return () => document.documentElement.classList.remove('vr-full')
    }, [on])
}

export function Logo({ to = '/', label = true }) {
    return <Link className="vr-logo" to={to} aria-label="Vloombox"><img src="/vloombox-logo.svg" alt="" width="26" height="26" />{label && 'Vloombox'}</Link>
}

/** The h1 of a screen: takes focus when the screen changes, so keyboard and screen readers follow. */
export function Heading({ children, focusKey }) {
    const ref = useRef(null)
    useEffect(() => { ref.current?.focus({ preventScroll: true }) }, [focusKey])
    return <h1 ref={ref} tabIndex={-1}>{children}</h1>
}

/** Back = browser back when there is a page of ours before this one, else the given path. */
export function BackButton({ to }) {
    const navigate = useNavigate()
    const { key } = useLocation()
    return (
        <button type="button" className="vr-tbtn" onClick={() => (key !== 'default' ? navigate(-1) : navigate(to, { replace: true }))}>
            <ChevronLeft size={20} aria-hidden="true" /> Back
        </button>
    )
}

export function Top({ left, mid, right, line = false, back = false }) {
    return (
        <header className={`vr-top${line ? ' has-line' : ''}${back ? ' is-back' : ''}`}>
            <div className="vr-top-side">{left}</div>
            {mid && <div className="vr-top-mid">{mid}</div>}
            <div className="vr-top-side is-end">{right}</div>
        </header>
    )
}

export function Btn({ busy, children, line, to, ...rest }) {
    const cls = `vr-btn${line ? ' is-line' : ''}`
    if (to) return <Link className={cls} to={to} {...rest}>{children}</Link>
    return <button type="button" className={cls} {...rest} disabled={rest.disabled || busy} aria-busy={busy || undefined}>{busy && <span className="vr-spin" aria-hidden="true" />}{children}</button>
}

export const Err = ({ id, children }) => (children ? <p className="vr-err" id={id} role="alert">{children}</p> : null)

export function Skeleton({ rows = 4, h = 52 }) {
    return (
        <div role="status" aria-label="Loading" style={{ display: 'grid', gap: 12 }}>
            {Array.from({ length: rows }, (_, i) => <span key={i} className="vr-sk" style={{ height: h - 12, width: i === 0 ? '60%' : '100%' }} />)}
        </div>
    )
}

export function Failed({ err, onRetry, title = 'This did not load' }) {
    return (
        <div className="vr-state" role="alert">
            <h2>{title}</h2>
            <p className="vr-small">{errorText(err)}</p>
            {onRetry && <Btn line onClick={() => onRetry()}>Try again</Btn>}
        </div>
    )
}

export function Empty({ title, children, action }) {
    return <div className="vr-state"><h2>{title}</h2>{children && <p className="vr-sub">{children}</p>}{action}</div>
}

/** One-of-many list with hairlines. options: [{ value, label, sub, end }] */
export function RadioRows({ name, legend, options, value, onChange, error }) {
    return (
        <fieldset className="vr-field" aria-invalid={!!error || undefined} aria-describedby={error ? `${name}-err` : undefined}>
            <legend className="sys-sr">{legend}</legend>
            <ul className="vr-list">
                {options.map((o) => (
                    <li key={o.value}>
                        <label className="vr-row">
                            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
                            <span className="vr-row-t">{o.sub ? <strong>{o.label}</strong> : o.label}{o.sub && <small>{o.sub}</small>}</span>
                            {o.end != null && <span className="vr-row-e">{o.end}</span>}
                        </label>
                    </li>
                ))}
            </ul>
            <Err id={`${name}-err`}>{error}</Err>
        </fieldset>
    )
}

export function Segmented({ name, legend, options, value, onChange, error, hideLegend }) {
    return (
        <fieldset className="vr-field" aria-describedby={error ? `${name}-err` : undefined}>
            <legend className={hideLegend ? 'sys-sr' : 'vr-label'} style={hideLegend ? undefined : { marginBottom: 8 }}>{legend}</legend>
            <div className="vr-seg">
                {options.map((o) => (
                    <label key={o.value} className={value === o.value ? 'is-on' : undefined}>
                        <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />{o.label}
                    </label>
                ))}
            </div>
            <Err id={`${name}-err`}>{error}</Err>
        </fieldset>
    )
}

export function SearchBox({ id, label, value, onChange, placeholder, onEnter }) {
    const ref = useRef(null)
    return (
        <div className="vr-search">
            <label className="sys-sr" htmlFor={id}>{label}</label>
            <Search size={18} aria-hidden="true" />
            <input ref={ref} id={id} className="vr-input" type="search" value={value} placeholder={placeholder} autoComplete="off" maxLength={80} enterKeyHint="search"
                onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter() } }} />
            {value && <button type="button" className="vr-search-x" aria-label="Clear search" onClick={() => { onChange(''); ref.current?.focus() }}><X size={18} aria-hidden="true" /></button>}
        </div>
    )
}

export const Chevron = () => <ChevronRight className="vr-chev" size={18} aria-hidden="true" />

/** One square per application, with the numbers beside it. */
export function Squares({ applied = 0, needs = 0, doing = 0, total = 0 }) {
    const left = Math.max(0, total - applied - needs - doing)
    const kinds = [['is-applied', applied, 'applied'], ['is-needs', needs, needs === 1 ? 'needs you' : 'need you'], ['is-doing', doing, 'in progress'], ['', left, 'to go']]
    const cells = kinds.flatMap(([c, n]) => Array.from({ length: n }, () => c)).slice(0, Math.max(total, 1))
    const shown = kinds.filter(([, n]) => n > 0)
    return (
        <div className="vr-sec">
            <div className={`vr-sq${total > 26 ? ' is-big' : ''}`} role="img" aria-label={shown.map(([, n, t]) => `${n} ${t}`).join(', ') || 'Nothing yet'}>
                {cells.map((c, i) => <i key={i} className={c || undefined} />)}
            </div>
            <ul className="vr-key" aria-hidden="true">{shown.map(([c, n, t]) => <li key={t}><i className={c || undefined} />{n} {t}</li>)}</ul>
        </div>
    )
}

/** Switch off (or not signed in where needed) -> the current site. */
export function AllRolesGate({ children, anonymous = false }) {
    const q = useOnboarding({ anonymous })
    if (q.isError) return <div className="vr"><main className="vr-body"><Failed err={q.error} onRetry={q.refetch} /></main></div>
    if (!q.data) return <div className="vr"><main className="vr-body"><Skeleton rows={5} /></main></div>
    if (!q.data.enabled) return <Navigate to="/" replace />
    return typeof children === 'function' ? children(q.data) : children
}

export function useDebounced(value, ms = 500) {
    const [v, setV] = useState(value)
    const s = JSON.stringify(value)
    useEffect(() => { const t = setTimeout(() => setV(JSON.parse(s)), ms); return () => clearTimeout(t) }, [s, ms])
    return v
}

export const plural = (n, one, many = `${one}s`) => `${Number(n).toLocaleString('en-IN')} ${n === 1 ? one : many}`
export const orList = (list, max = 2) => {
    const l = list.slice(0, max)
    return l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`
}
