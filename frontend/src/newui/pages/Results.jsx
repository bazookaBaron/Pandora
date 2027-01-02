// What came back from the applications, and the logins made on company sites. Old set-up links that land here go on to Profile.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { supabase } from '../../lib/supabase'
import { useAccounts, useReplyStats, useRevealPassword } from '../../lib/useAutoApply'
import { errorText, Icon, Page, State } from '../kit'
import { count } from './jobs/format'
import { copy } from './autoapply/Mail'
import { Failed, Head, Rows } from './autoapply/parts'
import { companyOf, pct } from './autoapply/results'
import { setupTarget } from './autoapply/setupLinks'
import './AutoApply.css'

const SHORT = 5

function Replies() {
    const q = useReplyStats()
    const [all, setAll] = useState(false)
    const d = q.data
    if (!d) return q.error ? <Failed title="Your results did not load" error={q.error} onRetry={q.refetch} /> : <Rows n={5} h={32} />
    const t = d.totals
    if (!t?.applied) return <State title="No applications yet">Results show after your first applications.<div><Link className="nui-btn" to="/autoapply/buy">Start applying</Link></div></State>
    const rows = d.by_role || []
    const since = d.since && new Date(d.since).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    return (
        <>
            <p className="au-sub">Last {d.window_days ?? 90} days{since ? `, since ${since}` : ''}</p>
            <dl className="au-funnel">
                <div><dt>Applied</dt><dd className="num">{t.applied}</dd></div>
                <div><dt>Replies</dt><dd className="num">{t.replies}<small>{pct(t.rate)}</small></dd></div>
                <div><dt>Interviews</dt><dd className="num">{t.interviews}<small>{pct(t.interview_rate)}</small></dd></div>
            </dl>
            {rows.length > 0 && (
                <table className="au-rates">
                    <thead><tr><th scope="col">Role</th><th scope="col">Applied</th><th scope="col">Replied</th></tr></thead>
                    <tbody>{(all ? rows : rows.slice(0, SHORT)).map((r) => <tr key={r.key}><th scope="row">{r.label}</th><td className="num">{r.applied}</td><td className="num">{pct(r.rate)}</td></tr>)}</tbody>
                </table>
            )}
            {rows.length > SHORT && <button type="button" className="au-link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
        </>
    )
}

const STATUS = { active: 'Active', pending_verify: 'Awaiting verification', locked: 'Locked', user_supplied: 'Your own login' }
// Showing a password needs a recent sign-in (401 reauth_required). With Google the person leaves the site: this remembers what to show after.
const PENDING = 'aa:reveal-after-auth'
const pending = {
    get: () => { try { return sessionStorage.getItem(PENDING) } catch { return null } },
    set: (host) => { try { sessionStorage.setItem(PENDING, host) } catch { /* private mode */ } },
    clear: () => { try { sessionStorage.removeItem(PENDING) } catch { /* private mode */ } },
}

function SignInAgain({ host, onDone, onCancel }) {
    const { user } = useAuth()
    const provider = user?.app_metadata?.provider || 'email'
    const [password, setPassword] = useState('')
    const [busy, setBusy] = useState(false)
    const [err, setErr] = useState('')
    async function confirm(e) {
        e.preventDefault()
        if (!password || busy) return
        setBusy(true); setErr('')
        try {
            const { error } = await supabase.auth.signInWithPassword({ email: user.email, password })
            if (error) throw error
            setPassword('')
            onDone()
        } catch (x) { setErr(errorText(x, 'Sign-in failed. Check your password.')) } finally { setBusy(false) }
    }
    async function leave() {
        setBusy(true); setErr('')
        pending.set(host)
        const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo: `${window.location.origin}/autoapply/account?section=sites` } })
        if (error) { setBusy(false); setErr(errorText(error)) }
    }
    const id = `again-${host}`
    return (
        <form className="au-again" onSubmit={confirm}>
            <p id={`${id}-t`}>For your security, sign in again to see saved passwords.</p>
            {provider === 'email' && <input id={id} type="password" aria-label="Your Vloombox password" placeholder="Your Vloombox password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />}
            <div className="au-opts">
                {provider === 'email' ? <button className="au-btn au-pri" disabled={busy || !password}>{busy ? 'Checking' : 'Confirm and show'}</button>
                    : <button type="button" className="au-btn au-pri" disabled={busy} onClick={leave}>{busy ? 'Opening' : `Sign in again with ${provider[0].toUpperCase()}${provider.slice(1)}`}</button>}
                <button type="button" className="au-btn" disabled={busy} onClick={onCancel}>Cancel</button>
            </div>
            {err && <p className="au-bad" role="alert">{err}</p>}
        </form>
    )
}

/** The password is fetched when asked for and forgotten when hidden. */
function Password({ host, resume }) {
    const reveal = useRevealPassword()
    const [pw, setPw] = useState(null)
    const [err, setErr] = useState(null)
    const show = () => { setErr(null); reveal.mutate(host, { onSuccess: (r) => setPw(r?.password || ''), onError: setErr }) }
    const began = useRef(false)
    useEffect(() => { if (resume && !began.current) { began.current = true; pending.clear(); show() } }, [resume]) // eslint-disable-line react-hooks/exhaustive-deps
    if (pw) return <p className="au-pw"><code aria-label={`Password for ${host}`}>{pw}</code><button type="button" className="au-link" onClick={() => copy(pw, 'Password copied')}>Copy</button><button type="button" className="au-link" onClick={() => { setPw(null); reveal.reset() }}>Hide</button></p>
    if (err?.code === 'reauth_required') return <SignInAgain host={host} onDone={show} onCancel={() => setErr(null)} />
    return <p className="au-pw"><button type="button" className="au-btn" disabled={reveal.isPending} onClick={show}>{reveal.isPending ? 'Opening' : 'Show password'}</button>{err ? <span className="au-bad" role="alert">{errorText(err)}</span> : pw === '' ? <span role="status">No password is saved for this site.</span> : <small>Each time is logged.</small>}</p>
}

function Sites() {
    const q = useAccounts()
    const [find, setFind] = useState('')
    const [back] = useState(pending.get)
    const [open, setOpen] = useState(back)
    const list = useMemo(() => q.data?.accounts || [], [q.data])
    const word = find.trim().toLowerCase().slice(0, 80)
    const hits = word ? list.filter((a) => [a.tenant_host, companyOf(a.tenant_host), a.login_email].some((v) => String(v || '').toLowerCase().includes(word))) : list
    if (!q.data) return q.error ? <Failed title="Your logins did not load" error={q.error} onRetry={q.refetch} /> : <Rows n={4} />
    if (!list.length) return <State title="No logins yet">Sites where we make a login for you show up here.</State>
    return (
        <>
            <p className="au-sub" role="status">{word ? `${hits.length} of ${list.length} match` : `${count(list.length, 'login')}. Passwords are encrypted.`}</p>
            {list.length > 6 && <label className="au-find"><Icon name="search" /><span className="vh">Search by company or site</span><input type="search" placeholder="Search a company" maxLength={80} autoComplete="off" value={find} onChange={(e) => setFind(e.target.value)} /></label>}
            <ul className="au-sites">{hits.map((a) => {
                const on = open === a.tenant_host
                return (
                    <li key={a.tenant_host}>
                        <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : a.tenant_host)}><b>{companyOf(a.tenant_host)}</b><span className={a.status === 'locked' ? 'au-bad' : undefined}>{STATUS[a.status] || a.status}</span><Icon name={on ? 'up' : 'down'} /></button>
                        {on && <div>
                            <dl className="au-sum"><div><dt>Site</dt><dd>{a.tenant_host}</dd></div><div><dt>Login</dt><dd>{a.login_email}</dd></div>{a.last_used_at && <div><dt>Last used</dt><dd>{new Date(a.last_used_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</dd></div>}</dl>
                            <Password host={a.tenant_host} resume={back === a.tenant_host} />
                        </div>}
                    </li>
                )
            })}{!hits.length && <li className="au-zero">No login for that company. <button type="button" className="au-link" onClick={() => setFind('')}>Clear search</button></li>}</ul>
        </>
    )
}

export default function Results() {
    const { search, hash } = useLocation()
    const [waiting] = useState(() => !!pending.get())
    const go = setupTarget(search, hash)
    const show = waiting ? 'sites' : go.show
    const sites = useRef(null)
    useEffect(() => { if (show === 'sites' && window.matchMedia('(max-width: 859.98px)').matches) sites.current?.scrollIntoView() }, [show])
    if (!show) return <Navigate to={go.to} replace />
    return (
        <Page name="auto" title="Results and logins">
            <div className="au-w">
                <Head title="Results and logins" />
                <div className="au-pair">
                    <section aria-labelledby="au-rep"><h2 id="au-rep">Replies</h2><Replies /></section>
                    <section id="sites" ref={sites} aria-labelledby="au-sit"><h2 id="au-sit">Company site logins</h2><Sites /></section>
                </div>
            </div>
        </Page>
    )
}
