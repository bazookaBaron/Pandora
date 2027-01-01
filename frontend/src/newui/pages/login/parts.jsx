import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon, Page } from '../../kit'
import { PROBLEM } from './rules'

// The logo as six rays: one fills for each part of the form that is complete, and they run round while we work.
const RAYS = [[0, 162], [90, 162], [135, 126], [180, 162], [270, 162], [315, 126]]
const Ray = ({ cls, a = 0, h }) => <rect className={cls} transform={`rotate(${a} 368 368)`} x="338" y={340 - h} width="60" height={h} rx="18" />
const Mark = ({ lit }) => (
    <svg className="lg-mark" viewBox="166 166 404 404" aria-hidden="true">
        {RAYS.map(([a, h]) => <Ray key={a} cls="lg-o" a={a} h={h} />)}
        {RAYS.map(([a, h]) => <Ray key={a} cls="lg-b" a={a} h={h} />)}
        {RAYS.map(([a, h], i) => <g key={a} className={i < lit ? 'is-on' : ''} transform={`rotate(${a} 368 368)`} style={{ '--i': i }}><Ray cls="lg-fill" h={h} /></g>)}
    </svg>
)

export function Frame({ title, sub, lit, busy, head, children }) {
    return (
        <Page name="login" title={title} foot={false}>
            <div className={`lg${busy ? ' is-busy' : ''}`}>
                <div className="lg-side"><Link className="lg-home" to="/" aria-label="Vloombox, home"><Mark lit={lit} /><b>Vloombox</b></Link></div>
                <div className="lg-main">
                    <h1 ref={head} tabIndex={-1}>{title}</h1>
                    {sub && <p className="lg-p">{sub}</p>}
                    {children}
                </div>
            </div>
        </Page>
    )
}

/** Values, messages and checks of one form. `checks` is { field: key of PROBLEM }. */
export function useFields(checks, start) {
    const [v, setV] = useState(start)
    const [bad, setBad] = useState({})
    const say = (k, msg) => setBad((b) => ({ ...b, [k]: msg }))
    const wrong = (k) => PROBLEM[checks[k]](v[k])
    // a message goes away as soon as what it says is no longer true
    const set = (k, x) => { setV((o) => ({ ...o, [k]: x })); if (bad[k] && (typeof bad[k] !== 'string' || !PROBLEM[checks[k]](x))) say(k, '') }
    const focus = (k) => requestAnimationFrame(() => document.getElementById(`lg-${k}`)?.focus())
    return {
        v, bad, say, focus, set,
        /** Spread on <Field>. Leaving a filled field checks it, except on the way to a link or button. */
        of: (k) => ({
            id: k, value: v[k], bad: bad[k],
            onChange: (e) => set(k, e.target.value),
            onBlur: (e) => { if (v[k] && !bad[k] && !e.relatedTarget?.closest?.('a,button')) say(k, wrong(k)) },
        }),
        filled: () => Object.keys(checks).filter((k) => !wrong(k)).length,
        /** Checks these fields, shows what is wrong and goes to the first one. */
        check: (keys) => {
            const all = Object.fromEntries(keys.map((k) => [k, wrong(k)]))
            setBad((b) => ({ ...b, ...all }))
            const first = keys.find((k) => all[k])
            if (first) focus(first)
            return !first
        },
    }
}

export function Field({ id, label, side, hint, bad, after, ...input }) {
    return (
        <div className="lg-f">
            <div className="lg-l"><label htmlFor={`lg-${id}`}>{label}</label>{side}</div>
            <div className="lg-c"><input id={`lg-${id}`} name={id} aria-describedby={`lg-${id}-m`} aria-invalid={bad ? true : undefined} {...input} />{after}</div>
            <p className={`lg-m${bad ? ' is-bad' : ''}`} id={`lg-${id}-m`}>{bad ? <><Icon name="alert" /><span>{bad}</span></> : hint}</p>
        </div>
    )
}

export function Password({ isNew, ...p }) {
    const [show, setShow] = useState(false)
    const n = p.value.length
    return (
        <Field {...p} type={show ? 'text' : 'password'} autoComplete={isNew ? 'new-password' : 'current-password'}
            hint={!isNew ? null : n >= 8 ? <span className="lg-ok"><Icon name="check" />Long enough</span> : n ? `${8 - n} more character${n === 7 ? '' : 's'}` : '8 characters or more'}
            after={<button type="button" className="lg-show" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>} />
    )
}

/** The one filled button, with its waiting text. Stays focusable while it works. */
export const Go = ({ busy, wait, children, side }) => (
    <div className="lg-go"><button className="nui-btn lg-pri" aria-disabled={busy || undefined}>{busy ? wait : children}</button>{side}</div>
)
export const Oops = ({ children }) => <div role="alert">{children && <p className="lg-err"><Icon name="alert" /><span>{children}</span></p>}</div>
export const Terms = () => <p className="lg-terms">By continuing you agree to our <Link to="/terms">Terms</Link> and <Link to="/privacy">Privacy policy</Link>.</p>

export const GoogleG = () => (
    <svg className="lg-g" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
        <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
        <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
        <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
    </svg>
)
