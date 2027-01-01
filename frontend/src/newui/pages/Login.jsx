// Sign in, create an account, reset and set a password. Same calls as the old page (login/actions.js). Demo: design/v3/pages/login.js
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { recovery } from '../../lib/recovery'
import { forgetReturnTo, rememberReturnTo, safeReturnTo, setLeaving } from '../../lib/returnTo'
import { Sk, toast } from '../kit'
import { google, resendConfirmation, saveNewPassword, sendReset, signIn, signUp } from './login/actions'
import { Field, Frame, Go, GoogleG, Oops, Password, Terms, useFields } from './login/parts'
import { inboxOf, linkProblem, typoFix } from './login/rules'
import './Login.css'

const WAIT_S = 60 // the mailers allow few emails, so "send again" waits

export default function Login() {
    const resetting = useSyncExternalStore(recovery.subscribe, recovery.pending)
    return resetting ? <NewPassword /> : <Entry />
}

// The view is in the address (?mode=signup, ?mode=reset), so Back works; ?next= stays with it.
const MODES = ['signup', 'reset']
function useMode() {
    const [params] = useSearchParams()
    const m = params.get('mode')
    const href = (mode) => { const p = new URLSearchParams(params); if (mode) p.set('mode', mode); else p.delete('mode'); const q = p.toString(); return `/auth${q ? `?${q}` : ''}` }
    return { mode: MODES.includes(m) ? m : 'signin', next: params.get('next'), href }
}

function Entry() {
    const { session } = useAuth()
    const navigate = useNavigate()
    const { mode, next, href } = useMode()
    const [email, setEmail] = useState('')
    const [sent, setSent] = useState(null) // { mode, why: 'signup' | 'reset', failed }
    const [broken, setBroken] = useState(() => linkProblem(window.location.hash))

    // The page asked for before signing in (?next=) is opened directly, also for a new account. Otherwise "/" decides: /welcome for a
    // new account, /jobs for the rest. It is remembered too, because Google comes back to "/". Must run before the redirect below.
    useEffect(() => { setLeaving(false); rememberReturnTo(next) }, [next])
    useEffect(() => {
        if (!session) return
        const to = safeReturnTo(next)
        if (to) forgetReturnTo()
        navigate(to || '/', { replace: true })
    }, [session, next, navigate])
    useEffect(() => { if (broken) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search) }, [broken])

    const common = { email, setEmail, href, onSent: (why, failed = '') => { setBroken(''); setSent({ mode, why, failed }) } }
    if (sent?.mode === mode) return <Sent key="sent" {...common} {...sent} onBack={() => setSent(null)} />
    if (mode === 'signup') return <SignUp key="signup" {...common} />
    if (mode === 'reset') return <Reset key="reset" {...common} />
    return <SignIn key="signin" {...common} broken={broken} />
}

// First view: go to the first field when there is a keyboard. Later views: the heading, so a screen reader says where we are.
let opened = false
function useStart(first) {
    const head = useRef(null)
    useEffect(() => {
        if (opened) head.current?.focus({ preventScroll: true })
        else if (first && window.matchMedia('(min-width:860px)').matches) document.getElementById(`lg-${first}`)?.focus({ preventScroll: true })
        const t = setTimeout(() => { opened = true }, 0)
        return () => clearTimeout(t)
    }, [first])
    return head
}

function useWork() {
    const [busy, setBusy] = useState('')
    const [oops, setOops] = useState(null)
    // Back from Google restores the page as it was left: not waiting any more
    useEffect(() => { const f = (e) => { if (e.persisted) setBusy('') }; window.addEventListener('pageshow', f); return () => window.removeEventListener('pageshow', f) }, [])
    return { busy, setBusy, oops, setOops }
}

function Google({ work }) {
    const go = async () => {
        if (work.busy) return
        work.setBusy('google'); work.setOops(null)
        const err = await google()
        if (err) { work.setOops(err); work.setBusy('') }
    }
    return (
        <>
            <button type="button" className="lg-google" onClick={go} aria-disabled={work.busy ? true : undefined}><GoogleG />{work.busy === 'google' ? 'Waiting for Google' : 'Continue with Google'}</button>
            <p className="lg-or"><span>or</span></p>
        </>
    )
}

function Email({ f, auto = 'username' }) {
    const p = f.of('email')
    const fix = !f.bad.email && typoFix(f.v.email.trim())
    return <Field {...p} label="Email" type="email" inputMode="email" autoComplete={auto} autoCapitalize="none" spellCheck={false}
        hint={fix && <span>Did you mean <button type="button" onClick={() => f.set('email', fix)}>{fix}</button>?</span>} />
}

function SignIn({ email, setEmail, href, onSent, broken }) {
    const head = useStart('email')
    const f = useFields({ email: 'email', pw: 'pw' }, { email, pw: '' })
    const work = useWork()
    const again = async () => {
        if (work.busy || !f.check(['email'])) return
        const to = f.v.email.trim()
        work.setBusy('mail')
        const err = await resendConfirmation(to)
        work.setBusy('')
        if (err) return work.setOops(err)
        setEmail(to); onSent('signup')
    }
    const submit = async (e) => {
        e.preventDefault()
        if (work.busy || !f.check(['email', 'pw'])) return
        setEmail(f.v.email.trim()); work.setOops(null); work.setBusy('in')
        const no = await signIn(f.v)
        if (!no) return // the session arrives and Entry leaves the page
        work.setBusy('')
        if (no.kind === 'wrong') { f.say('pw', <>{no.text} Try again or <Link to={href('reset')}>set a new password</Link>.</>); f.focus('pw') }
        else work.setOops(no.kind === 'confirm' ? 'confirm' : no.text)
    }
    const resend = <button type="button" onClick={again}>{work.busy === 'mail' ? 'Sending' : 'Send the link again'}</button>
    return (
        <Frame title="Sign in" head={head} busy={!!work.busy} lit={f.filled() * 3}>
            {broken && !work.oops && <Oops>{broken} {resend}</Oops>}
            <Google work={work} />
            <form noValidate onSubmit={submit}>
                <Email f={f} />
                <Password {...f.of('pw')} label="Password" side={<Link to={href('reset')} onClick={() => setEmail(f.v.email.trim())}>Forgot password?</Link>} />
                <Go busy={work.busy === 'in'} wait="Signing in" side={<Link to={href('signup')} onClick={() => setEmail(f.v.email.trim())}>Create an account</Link>}>Sign in</Go>
                <Oops>{work.oops === 'confirm' ? <>Confirm your email first. {resend}</> : work.oops}</Oops>
            </form>
            <Terms />
        </Frame>
    )
}

function SignUp({ email, setEmail, href, onSent }) {
    const head = useStart('name')
    const f = useFields({ name: 'name', email: 'email', pw: 'newPw' }, { name: '', email, pw: '' })
    const work = useWork()
    const submit = async (e) => {
        e.preventDefault()
        if (work.busy || !f.check(['name', 'email', 'pw'])) return
        setEmail(f.v.email.trim()); work.setOops(null); work.setBusy('up')
        const r = await signUp(f.v)
        if (r.done === 'in') return // no confirmation needed: the session arrives and Entry leaves the page
        work.setBusy('')
        if (r.taken) {
            f.say('email', <>This email already has an account. <Link to={href()}>Sign in</Link>, continue with Google, or <Link to={href('reset')}>set a new password</Link>.</>)
            return f.focus('email')
        }
        if (r.error) return work.setOops(r.error)
        onSent('signup', r.done === 'unsent' ? 'Your account is ready, but the email did not go out.' : '')
    }
    return (
        <Frame title="Create an account" head={head} busy={!!work.busy} lit={f.filled() * 2}>
            <Google work={work} />
            <form noValidate onSubmit={submit}>
                <Field {...f.of('name')} label="Your name" type="text" autoComplete="name" autoCapitalize="words" />
                <Email f={f} />
                <Password {...f.of('pw')} label="Password" isNew />
                <Go busy={work.busy === 'up'} wait="Creating account" side={<Link to={href()} onClick={() => setEmail(f.v.email.trim())}>I have an account</Link>}>Create account</Go>
                <Oops>{work.oops}</Oops>
            </form>
            <Terms />
        </Frame>
    )
}

function Reset({ email, setEmail, href, onSent }) {
    const head = useStart('email')
    const f = useFields({ email: 'email' }, { email })
    const work = useWork()
    const submit = async (e) => {
        e.preventDefault()
        if (work.busy || !f.check(['email'])) return
        const to = f.v.email.trim()
        setEmail(to); work.setOops(null); work.setBusy('mail')
        const err = await sendReset(to)
        work.setBusy('')
        if (err) work.setOops(err)
        else onSent('reset')
    }
    return (
        <Frame title="Reset your password" sub="We email you a link to set a new one." head={head} busy={!!work.busy} lit={f.filled() * 6}>
            <form noValidate onSubmit={submit}>
                <Email f={f} />
                <Go busy={!!work.busy} wait="Sending" side={<Link to={href()}>Back to sign in</Link>}>Send link</Go>
                <Oops>{work.oops}</Oops>
            </form>
        </Frame>
    )
}

function Sent({ email, href, why, failed, onBack }) {
    const head = useStart()
    const [left, setLeft] = useState(WAIT_S)
    const [busy, setBusy] = useState(false)
    const [oops, setOops] = useState(failed)
    const [ok, setOk] = useState(!failed)
    useEffect(() => { if (left <= 0) return undefined; const t = setTimeout(() => setLeft(left - 1), 1000); return () => clearTimeout(t) }, [left])
    const again = async () => {
        if (busy || left > 0) return
        setBusy(true); setOops('')
        const err = await (why === 'reset' ? sendReset(email) : resendConfirmation(email))
        setBusy(false); setLeft(WAIT_S); setOops(err)
        if (!err) { setOk(true); toast('Sent again') }
    }
    const box = ok && inboxOf(email)
    return (
        <Frame title={ok ? 'Check your email' : 'Account created'} head={head} busy={busy} lit={6}>
            {ok && <p className="lg-to">We sent a link to <b>{email}</b>. {why === 'reset' ? 'Open it to set a new password.' : 'Open it to confirm your account.'}</p>}
            <Oops>{oops}</Oops>
            {box && <div className="lg-go"><a className="nui-btn lg-pri" href={box[1]} target="_blank" rel="noopener noreferrer">Open {box[0]}</a></div>}
            <dl className="lg-help">
                <div><dt>Nothing there?</dt><dd>{ok && 'Look in spam, or '}<button type="button" className="num" disabled={left > 0 || busy} onClick={again}>{busy ? 'Sending' : left > 0 ? `${ok ? 's' : 'S'}end again in ${left}s` : `${ok ? 's' : 'S'}end it again`}</button></dd></div>
                <div><dt>Wrong address?</dt><dd><button type="button" onClick={onBack}>Change it</button></dd></div>
                <div><dt>{why === 'reset' ? 'Remember it?' : 'Confirmed?'}</dt><dd><Link to={href()} onClick={onBack}>Sign in</Link></dd></div>
            </dl>
        </Frame>
    )
}

// Opened from the reset email. The link already signed the person in; here they only choose the new password.
function NewPassword() {
    const { user, loading } = useAuth()
    const navigate = useNavigate()
    const head = useStart('pw')
    const f = useFields({ pw: 'newPw' }, { pw: '' })
    const work = useWork()
    const leave = () => { navigate('/', { replace: true }); recovery.clear() }
    const save = async (e) => {
        e.preventDefault()
        if (work.busy || !f.check(['pw'])) return
        work.setOops(null); work.setBusy('save')
        const err = await saveNewPassword(f.v.pw)
        if (err) { work.setOops(err); return work.setBusy('') }
        toast('Your new password is saved')
        leave()
    }
    if (loading) return <Frame title="Set a new password" head={head} lit={0} busy><div className="lg-sk" role="status" aria-label="Loading"><Sk w="40%" /><Sk h={42} /></div></Frame>
    if (!user) return (
        <Frame title="This link does not work" sub="It has expired or was already used. Ask for a new one with “Forgot password?”." head={head} lit={0}>
            <div className="lg-go"><button type="button" className="nui-btn lg-pri" onClick={() => recovery.clear()}>Back to sign in</button></div>
        </Frame>
    )
    return (
        <Frame title="Set a new password" sub={user.email ? `For ${user.email}` : null} head={head} busy={!!work.busy} lit={f.filled() * 6}>
            <form noValidate onSubmit={save}>
                <input type="email" name="username" autoComplete="username" value={user.email || ''} readOnly hidden />
                <Password {...f.of('pw')} label="New password" isNew />
                <Go busy={!!work.busy} wait="Saving" side={<button type="button" className="nui-btn is-text" onClick={() => !work.busy && leave()}>Keep my old password</button>}>Save password</Go>
                <Oops>{work.oops}</Oops>
            </form>
        </Frame>
    )
}
