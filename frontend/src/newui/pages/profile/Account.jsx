import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Icon, Seg, Sheet, errorText, toast } from '../../kit'
import { useTheme } from '../../../contexts/ThemeContext'
import { apiFetch } from '../../../lib/apiClient'
import { supabase } from '../../../lib/supabase'
import { useEntitlements } from '../../../lib/useEntitlements'
import { usePush } from '../../../lib/usePush'
import { aaKeys, useEmailForward, useRequestForward, useSaveProfile, useWallet } from '../../../lib/useAutoApply'
import { dateText } from './model'

const TopUp = lazy(() => import('../autoapply/TopUp'))
const QUIET = { meta: { inlineError: true } }
const PLAN = { pro: 'Pro', max: 'Max' }
const money = (p) => `₹${(Number(p || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`

const Row = ({ label, children, note, action }) => <div><dt>{label}</dt><dd>{children}{note && <small>{note}</small>}</dd><dd className="a">{action}</dd></div>
const Lk = (p) => <button type="button" className="pf-lk" {...p} />

/** A row that opens into a one-line form. */
function Inline({ label, onSave, onClose, children, ok = true, save = 'Save' }) {
    const [busy, setBusy] = useState(false)
    const [err, setErr] = useState('')
    const form = useRef(null)
    useEffect(() => { form.current?.querySelector('input')?.focus() }, [])
    return (
        <form className="pf-open" ref={form} aria-label={label} onKeyDown={(e) => { if (e.key === 'Escape' && !busy) onClose() }} onSubmit={async (e) => {
            e.preventDefault()
            if (busy || !ok) return
            setBusy(true); setErr('')
            try { await onSave(); onClose() } catch (x) { setErr(errorText(x)); setBusy(false) }
        }}>
            {children}
            {err && <p className="pf-h is-bad" role="alert">{err}</p>}
            <div className="pf-acts"><button className="nui-btn is-line" disabled={busy || !ok}>{busy ? 'Saving' : save}</button><Lk onClick={onClose} disabled={busy}>Cancel</Lk></div>
        </form>
    )
}

function NameRow({ user, name }) {
    const [open, setOpen] = useState(false)
    const [v, setV] = useState(name)
    if (!open) return <Row label="Account name" action={<Lk onClick={() => { setV(name); setOpen(true) }}>Change</Lk>}>{name}</Row>
    return <div className="is-open"><dt>Account name</dt><dd><Inline label="Account name" ok={!!v.trim()} onClose={() => setOpen(false)} onSave={async () => {
        const full_name = v.trim()
        if (full_name === (user.user_metadata?.full_name || '')) return
        const { error } = await supabase.auth.updateUser({ data: { full_name } })
        if (error) throw error
        toast.success('Account name saved')
    }}><div className="pf-in"><input type="text" aria-label="Account name" maxLength={80} autoComplete="name" value={v} onChange={(e) => setV(e.target.value)} /></div></Inline></dd></div>
}

const strength = (p) => ['Weak', 'Weak', 'Fair', 'Good', 'Strong'][[p.length >= 8, /[A-Z]/.test(p), /[0-9]/.test(p), /[^A-Za-z0-9]/.test(p)].filter(Boolean).length]
function PasswordRow({ user, oauth }) {
    const [open, setOpen] = useState(false)
    const [v, setV] = useState('')
    const [see, setSee] = useState(false)
    if (!open) return <Row label="Password" note={oauth ? 'Add one to sign in with your e-mail too.' : undefined} action={<Lk onClick={() => { setV(''); setSee(false); setOpen(true) }}>{oauth ? 'Add' : 'Change'}</Lk>}>{oauth ? 'Not needed' : 'Set'}</Row>
    return <div className="is-open"><dt>New password</dt><dd><Inline label="New password" ok={v.length >= 8} onClose={() => { setV(''); setOpen(false) }} onSave={async () => {
        const { error } = await supabase.auth.updateUser({ password: v })
        if (error) throw error
        toast.success('Password changed')
    }}>
        <input type="text" className="vh" tabIndex={-1} aria-hidden="true" autoComplete="username" value={user.email || ''} readOnly />
        <div className="pf-in"><input type={see ? 'text' : 'password'} aria-label="New password" aria-describedby="pf-pw-h" autoComplete="new-password" maxLength={72} value={v} onChange={(e) => setV(e.target.value)} /><Lk onClick={() => setSee(!see)}>{see ? 'Hide' : 'Show'}</Lk></div>
        <p className="pf-h" id="pf-pw-h" aria-live="polite">{v.length >= 8 ? strength(v) : 'At least 8 characters.'}</p>
    </Inline></dd></div>
}

function Money() {
    const w = useWallet()
    const [adding, setAdding] = useState(false)
    const d = w.data
    return <><Row label="Wallet" note={d?.held_paise > 0 ? `${money(d.held_paise)} kept for jobs being applied to` : undefined} action={w.isError ? <Lk onClick={() => w.refetch()}>Try again</Lk> : <Lk onClick={() => setAdding(true)}>Add money</Lk>}>{d ? <span className="num">{money(d.balance_paise)}</span> : w.isError ? 'Did not load' : '…'}</Row>{adding && <Suspense fallback={null}><TopUp onClose={() => setAdding(false)} /></Suspense>}</>
}

/** Company replies reach the person's own inbox after one tap on a link (Cloudflare checks the address). */
function Replies({ me }) {
    const qc = useQueryClient()
    const live = useEmailForward()
    const send = useRequestForward(QUIET)
    const first = me.email?.forward
    const f = first?.status === 'pending' ? live.data || first : first
    const done = f?.status === 'verified'
    useEffect(() => { if (done && first?.status === 'pending') void qc.invalidateQueries({ queryKey: aaKeys.me }) }, [done, first?.status, qc])
    if (!f || f.status === 'off') return null
    const wait = f.status === 'pending'
    return <Row label="Company replies" note={send.isError ? errorText(send.error) : wait ? `Tap the link in the Cloudflare e-mail sent to ${f.address}.` : !done ? `We send one link to ${f.address}. Tap it once.` : undefined}
        action={!done && <Lk disabled={send.isPending} onClick={() => send.mutate()}>{send.isPending ? 'Sending' : wait ? 'Send again' : 'Send the link'}</Lk>}>{done ? `Sent on to ${f.address}` : wait ? 'Waiting for your tap' : 'Only in Auto Apply'}</Row>
}

const PUSH = { unsupported: 'This browser cannot show them.', unavailable: 'Not available right now.', denied: 'Blocked in your browser settings.' }
function Alerts({ me }) {
    const save = useSaveProfile()
    const push = usePush()
    const want = save.isPending ? save.variables?.alert_prefs?.email : me.alert_prefs?.email
    const can = push.status === 'on' || push.status === 'off'
    return <div className="is-open"><dt>Alerts</dt><dd>
        <label className="pf-chk"><input type="checkbox" checked={!!want} disabled={save.isPending} onChange={(e) => save.mutate({ alert_prefs: { email: e.target.checked } })} />By e-mail</label>
        <label className="pf-chk"><input type="checkbox" checked={push.status === 'on'} disabled={!can || push.busy} onChange={() => push.toggle()} />On this device</label>
        {(push.error || PUSH[push.status]) && <small>{push.error || PUSH[push.status]}</small>}
    </dd></div>
}

export const CONSENT = 'I agree that Vloombox submits job applications on my behalf using my profile, resume and answers, and creates accounts on company career sites where needed. I can pause anytime.'
/** The agreement and the end of setup, together, as the setup page did. */
export function useConsent(me, login) {
    const save = useSaveProfile()
    return { busy: save.isPending, agree: () => save.mutateAsync({ email_mode: 'inbox', contact_email: me.email?.contact_email || login || '', alert_prefs: { email: me.alert_prefs?.email ?? true }, consent: true, onboarding_done: true }).then(() => { toast.success('Auto Apply is on'); return true }, () => false) }
}

function Feedback({ onClose }) {
    const [kind, setKind] = useState('feature')
    const [v, setV] = useState('')
    const [state, setState] = useState({})
    const send = async () => {
        const message = v.trim()
        if (message.length < 10) return setState({ err: 'Write at least 10 characters.' })
        setState({ busy: true })
        try { await apiFetch('/api/feedback', { json: { kind, message } }); toast.success('Sent. Thank you.'); onClose() } catch (e) { setState({ err: errorText(e) }) }
    }
    return (
        <Sheet title="Send feedback" className="pf-note" onClose={onClose} footer={<><button type="button" className="nui-btn" disabled={state.busy} onClick={send}>{state.busy ? 'Sending' : 'Send'}</button><button type="button" className="nui-btn is-text" data-close="">Cancel</button></>}>
            <Seg label="Kind" value={kind} onChange={setKind} options={[['feature', 'Idea'], ['bug', 'Problem']]} />
            <label className="pf-fl" htmlFor="pf-note">{kind === 'bug' ? 'What went wrong, and where?' : 'What would help you?'}</label>
            <div className="pf-in"><textarea id="pf-note" data-focus="" rows={5} maxLength={4000} value={v} aria-invalid={state.err ? true : undefined} aria-describedby="pf-note-h" onChange={(e) => { setV(e.target.value); if (state.err) setState({}) }} /></div>
            <p className={`pf-h${state.err ? ' is-bad' : ''}`} id="pf-note-h" role={state.err ? 'alert' : undefined}>{state.err}</p>
        </Sheet>
    )
}

export function Account({ user, me, name, mayLeave, logout }) {
    const { plan, resolved, isLoading, subscription } = useEntitlements()
    const { theme, toggleTheme } = useTheme()
    const [note, setNote] = useState(false)
    const [busy, setBusy] = useState(false)
    const provider = user.app_metadata?.provider || 'email', oauth = provider !== 'email'
    const known = resolved ?? !isLoading
    const ends = subscription?.cancel_at_period_end || subscription?.status === 'cancelled' ? subscription?.current_period_end || subscription?.current_end : null
    const address = me?.email?.address
    const copy = () => navigator.clipboard.writeText(address).then(() => toast.success('Address copied'), () => toast.error('Copying is blocked in this browser.'))
    return (
        <section className="pf-p" aria-labelledby="pf-account" id="account">
            <header><h2 id="pf-account">Account and plan</h2></header>
            <div className="pf-b">
                <div className="pf-acc">
                    <dl className="pf-dl">
                        <Row label="Sign-in e-mail" note={`${oauth ? `With ${provider === 'google' ? 'Google' : provider[0].toUpperCase() + provider.slice(1)}. ` : ''}Joined ${dateText(String(user.created_at || '').slice(0, 10))}`}>{user.email}</Row>
                        <NameRow user={user} name={name} />
                        <PasswordRow user={user} oauth={oauth} />
                    </dl>
                    <dl className="pf-dl">
                        <Row label="Plan" note={ends ? `Ends ${dateText(String(ends).slice(0, 10))}` : undefined} action={<Link className="pf-lk" to="/pricing">{PLAN[plan] ? 'Manage' : 'See plans'}</Link>}>{known ? PLAN[plan] || 'Free' : '…'}</Row>
                        {me && <Money />}
                        {me?.consent_at && <Row label="Auto Apply" note={`You agreed on ${dateText(me.consent_at.slice(0, 10))}`} action={<Link className="pf-lk" to="/autoapply">Open</Link>}>May apply for you</Row>}
                    </dl>
                    <dl className="pf-dl">
                        {address && <Row label="Apply address" note="Companies write to you here." action={<button type="button" className="pf-ico" aria-label="Copy apply address" onClick={copy}><Icon name="copy" /></button>}>{address}</Row>}
                        {me && <Replies me={me} />}
                        {me && <Alerts me={me} />}
                        <Row label="Colours"><Seg label="Colours" value={theme} onChange={toggleTheme} options={[['light', 'Light'], ['dark', 'Dark']]} /></Row>
                    </dl>
                </div>
                <div className="pf-links">
                    <Lk onClick={() => setNote(true)}>Send feedback</Lk>
                    <Link className="pf-lk" to="/contact">Get help</Link>
                    <Link className="pf-lk" to="/contact">Ask us to delete your account</Link>
                    <button type="button" className="nui-btn is-line" disabled={busy} onClick={async () => { if (!mayLeave()) return; setBusy(true); try { await logout() } finally { setBusy(false) } }}>{busy ? 'Signing out' : 'Sign out'}</button>
                </div>
            </div>
            {note && <Feedback onClose={() => setNote(false)} />}
        </section>
    )
}
