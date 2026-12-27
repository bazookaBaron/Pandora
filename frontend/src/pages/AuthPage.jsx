import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useNavigate, useSearchParams, Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { recovery } from '../lib/recovery'
import { rememberReturnTo, setLeaving } from '../lib/returnTo'
import { useToast } from '../components/shared/Toaster'

// Sign-up / resend through our server (routes/authEmail.js, sent with Resend). Returns null when the server says to
// fall back to Supabase's own mailer (503/502 { fallback: true }) or is unreachable.
async function postAuthEmail(path, body) {
    try {
        const r = await fetch(`/api/auth/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        const j = await r.json().catch(() => ({}))
        if (j && j.fallback) return null
        return { ok: r.ok, status: r.status, ...j }
    } catch {
        return null
    }
}
import { useAuth } from '../contexts/AuthContext'
import { useCompanyOptions } from '../lib/useReferrals'
import { track, EVENTS } from '../lib/analytics'
import Navbar from '../components/Navbar'
import { PageContainer } from '../components/shared/Layout'
import { PageHeader, SmallTabs, TabPanel } from '../components/ui'

// Free-text company field with a suggestion dropdown. Suggestions need an
// authenticated session (the catalog endpoint is bearer-gated), so on the
// public auth screen this degrades gracefully to a plain text input.
function CompanyAutocomplete({ id, value, onChange, placeholder = 'Start typing a company…', required = false }) {
    const [open, setOpen] = useState(false)
    const [debounced, setDebounced] = useState(value || '')
    const boxRef = useRef(null)

    useEffect(() => {
        const t = setTimeout(() => setDebounced(value || ''), 200)
        return () => clearTimeout(t)
    }, [value])

    useEffect(() => {
        const onDoc = (e) => {
            if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false)
        }
        document.addEventListener('mousedown', onDoc)
        return () => document.removeEventListener('mousedown', onDoc)
    }, [])

    const { data } = useCompanyOptions(debounced)
    const typed = (value || '').trim().toLowerCase()
    const options = (data?.companies || []).filter((c) => c.toLowerCase() !== typed)

    return (
        <div ref={boxRef} style={{ position: 'relative' }}>
            <input
                id={id}
                type="text"
                className="input-field"
                autoComplete="off"
                required={required}
                placeholder={placeholder}
                value={value}
                onChange={(e) => { onChange(e.target.value); setOpen(true) }}
                onFocus={() => setOpen(true)}
            />
            {open && options.length > 0 && (
                <div style={{
                    position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0,
                    background: 'var(--panel)', border: '1px solid var(--subtle)', borderRadius: 6,
                    maxHeight: 200, overflowY: 'auto', zIndex: 50,
                    boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
                }}>
                    {options.map((c) => (
                        <div
                            key={c}
                            onMouseDown={(e) => { e.preventDefault(); onChange(c); setOpen(false) }}
                            style={{
                                padding: '7px 12px', cursor: 'pointer', fontSize: 'var(--text-sm)',
                                color: 'var(--accent)', borderBottom: '1px solid var(--subtle)',
                            }}
                            onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--subtle)'; e.currentTarget.style.color = 'var(--bright)' }}
                            onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; e.currentTarget.style.color = 'var(--accent)' }}
                        >
                            {c}
                        </div>
                    ))}
                </div>
            )}
        </div>
    )
}

function PwStrengthBar({ password }) {
    let score = 0
    if (password.length >= 8) score++
    if (/[A-Z]/.test(password)) score++
    if (/[0-9]/.test(password)) score++
    if (/[^A-Za-z0-9]/.test(password)) score++

    const levels = [
        { pct: '0%', color: 'transparent', text: '' },
        { pct: '25%', color: 'var(--sys-danger)', text: 'Weak' },
        { pct: '50%', color: 'var(--sys-attention)', text: 'Fair' },
        { pct: '75%', color: 'var(--sys-waiting)', text: 'Good' },
        { pct: '100%', color: 'var(--sys-success)', text: 'Strong' },
    ]
    const level = levels[score]

    if (!password) return null
    return (
        <div style={{ marginTop: 6 }}>
            <div className="pw-strength">
                <div className="pw-strength-bar" style={{ width: level.pct, background: level.color }} />
            </div>
            {level.text && <p className="field-hint" style={{ marginTop: 4 }}>{level.text}</p>}
        </div>
    )
}

// Supabase's built-in mailer allows only a few auth emails per hour, so keep
// users from burning the quota with repeated clicks.
const RESEND_COOLDOWN_S = 60

const confirmRedirectUrl = () => `${window.location.origin}/auth`

// Turn Supabase mailer failures into something actionable instead of a raw
// "Error sending confirmation email" / "email rate limit exceeded".
function signupErrorMessage(error) {
    const msg = error?.message || 'Something went wrong. Please try again.'
    if (error?.status === 429 || /rate limit/i.test(msg)) {
        return 'Too many emails sent recently. Please wait a few minutes and try again, or continue with Google.'
    }
    if (/sending (confirmation|magic link)? ?email|smtp|not authorized/i.test(msg)) {
        return 'We could not send the confirmation email right now. Please try again in a few minutes, or continue with Google.'
    }
    return msg
}

// Opened from a "Forgot password?" email. The link already signed the user in; they only choose the new password here.
function NewPasswordForm() {
    const { user, loading } = useAuth()
    const navigate = useNavigate()
    const toast = useToast()
    const [pw, setPw] = useState('')
    const [show, setShow] = useState(false)
    const [saving, setSaving] = useState(false)
    const [err, setErr] = useState('')

    const leave = () => { navigate('/', { replace: true }); recovery.clear() }
    const save = async (e) => {
        e.preventDefault()
        if (saving) return
        if (pw.length < 8) { setErr('Use at least 8 characters.'); return }
        setSaving(true)
        setErr('')
        try {
            const { error } = await supabase.auth.updateUser({ password: pw })
            if (error) throw error
            toast.success('Your new password is saved.')
            leave()
        } catch (ex) {
            setErr(ex?.message || 'Could not save the password. Try again.')
            setSaving(false)
        }
    }

    return (
        <>
            <Navbar />
            <PageContainer width="sm" className="auth-page">
                <PageHeader section="me" title="Choose a new password" subtitle={user?.email ? `For ${user.email}` : null} />
                <div className="auth-card">
                    {loading ? (
                        <div className="spinner-lg" role="status" aria-label="Loading" style={{ margin: '24px auto' }} />
                    ) : !user ? (
                        <>
                            <div className="auth-status auth-status--error" role="alert">
                                This link has expired or was already used. Ask for a new one with “Forgot password?”.
                            </div>
                            <button type="button" className="sys-tone-btn is-block auth-submit" onClick={() => recovery.clear()}>Back to sign in</button>
                        </>
                    ) : (
                        <form onSubmit={save} className="auth-form">
                            <input type="email" name="username" autoComplete="username" value={user.email || ''} readOnly hidden />
                            <div className="sys-field">
                                <label className="sys-field-label" htmlFor="auth-new-pw">New password</label>
                                <div className="pw-row">
                                    <input
                                        id="auth-new-pw" type={show ? 'text' : 'password'} className="input-field"
                                        placeholder="Min. 8 characters" minLength={8} autoComplete="new-password" autoFocus
                                        value={pw} onChange={e => setPw(e.target.value)} required
                                    />
                                    <button type="button" className="icon-btn" onClick={() => setShow(v => !v)}
                                        aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>
                                        <EyeIcon open={show} />
                                    </button>
                                </div>
                                <PwStrengthBar password={pw} />
                            </div>
                            <button type="submit" className="sys-tone-btn is-block auth-submit" disabled={saving} aria-busy={saving || undefined}>
                                {saving && <span className="sys-spin" aria-hidden="true" />}
                                <span>{saving ? 'Saving…' : 'Save password'}</span>
                            </button>
                            {err && <div className="auth-status auth-status--error" role="alert">{err}</div>}
                            <div className="forgot-row">
                                <button type="button" className="link-btn" onClick={leave} disabled={saving}>Keep my old password</button>
                            </div>
                        </form>
                    )}
                </div>
            </PageContainer>
        </>
    )
}

export default function AuthPage() {
    const resetting = useSyncExternalStore(recovery.subscribe, recovery.pending)
    return resetting ? <NewPasswordForm /> : <SignInPage />
}

function SignInPage() {
    const { session } = useAuth()
    const navigate = useNavigate()
    const [params] = useSearchParams()
    const next = params.get('next')
    const [tab, setTab] = useState('login')
    const [status, setStatus] = useState({ msg: '', type: '' })
    const [loading, setLoading] = useState(false)

    // Login fields
    const [loginEmail, setLoginEmail] = useState('')
    const [loginPw, setLoginPw] = useState('')
    const [showLoginPw, setShowLoginPw] = useState(false)

    // Signup fields
    const [signupName, setSignupName] = useState('')
    const [signupEmail, setSignupEmail] = useState('')
    const [signupPw, setSignupPw] = useState('')
    const [showSignupPw, setShowSignupPw] = useState(false)
    const [signupCompany, setSignupCompany] = useState('')
    const [signupPosition, setSignupPosition] = useState('')
    const [signupYoe, setSignupYoe] = useState('')

    // Must run before the redirect below: "/" (StartPage) opens the remembered page, also after Google.
    useEffect(() => {
        setLeaving(false)
        rememberReturnTo(next)
    }, [next])

    useEffect(() => {
        if (session) navigate('/', { replace: true })
    }, [session, navigate])

    const clearStatus = () => setStatus({ msg: '', type: '' })

    const handleLogin = async (e) => {
        e.preventDefault()
        setLoading(true)
        clearStatus()
        const { error } = await supabase.auth.signInWithPassword({ email: loginEmail, password: loginPw })
        setLoading(false)
        if (error) {
            // Unconfirmed email/password account — offer to resend the link.
            if (/email not confirmed/i.test(error.message || '')) {
                setPendingConfirmEmail(loginEmail.trim())
                setStatus({ msg: 'Please confirm your email first. Didn\'t get the link? Resend it below.', type: 'error' })
            } else {
                setStatus({ msg: error.message, type: 'error' })
            }
        } else {
            track(EVENTS.LOGIN, { method: 'password' })
            setStatus({ msg: 'Signed in! Redirecting…', type: 'ok' })
        }
    }

    const handleSignup = async (e) => {
        e.preventDefault()
        clearStatus()
        const company = signupCompany.trim()
        const position = signupPosition.trim()
        const yoeNum = Number(signupYoe)
        if (!company || !position || signupYoe === '' || Number.isNaN(yoeNum) || yoeNum < 0) {
            setStatus({ msg: 'Company, position, and years of experience are required.', type: 'error' })
            return
        }
        setLoading(true)
        const email = signupEmail.trim()
        const viaServer = await postAuthEmail('signup', {
            email, password: signupPw, full_name: signupName, company, position, years_of_experience: yoeNum, redirectTo: confirmRedirectUrl(),
        })
        if (viaServer) {
            setLoading(false)
            if (!viaServer.ok && viaServer.error !== 'send_failed') {
                setStatus({ msg: viaServer.message || 'Could not create the account. Try again.', type: 'error' })
                return
            }
            track(EVENTS.SIGNUP, { method: 'password' })
            setPendingConfirmEmail(email)
            setResendCooldown(RESEND_COOLDOWN_S)
            setStatus(viaServer.ok
                ? { msg: `Account created! We sent a confirmation link to ${email}. Check your inbox and spam folder, then sign in.`, type: 'ok' }
                : { msg: viaServer.message, type: 'error' })
            return
        }
        const { data, error } = await supabase.auth.signUp({
            email,
            password: signupPw,
            options: {
                // Without this the confirmation link points at the project's
                // Site URL. Must also be in Supabase Auth → URL Configuration →
                // Redirect URLs, otherwise Supabase falls back to the Site URL.
                emailRedirectTo: confirmRedirectUrl(),
                data: {
                    full_name: signupName,
                    // Referral-profile fields — the DB trigger reads these into
                    // `profiles` on account creation.
                    company,
                    position,
                    years_of_experience: yoeNum,
                },
            },
        })
        setLoading(false)
        if (error) {
            console.error('[auth] signUp failed:', error.status, error.message)
            setStatus({ msg: signupErrorMessage(error), type: 'error' })
            return
        }
        // Supabase answers a sign-up for an address that is already registered
        // (e.g. via Google) with a fake success: a user with no identities and
        // NO email sent. Say so instead of telling them to check their inbox.
        if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
            setStatus({
                msg: 'An account with this email already exists. Sign in instead — use "Continue with Google" if you signed up with Google, or "Forgot password?" to set a password.',
                type: 'error',
            })
            return
        }
        track(EVENTS.SIGNUP, { method: 'password' })
        if (data?.session) {
            // Email confirmation is off for this project — already signed in.
            setStatus({ msg: 'Account created! Redirecting…', type: 'ok' })
            return
        }
        setPendingConfirmEmail(email)
        setResendCooldown(RESEND_COOLDOWN_S)
        setStatus({ msg: `Account created! We sent a confirmation link to ${email}. Check your inbox and spam folder, then sign in.`, type: 'ok' })
    }

    // ── Resend confirmation email ────────────────────────────────────
    const [pendingConfirmEmail, setPendingConfirmEmail] = useState('')
    const [resendCooldown, setResendCooldown] = useState(0)
    const [resending, setResending] = useState(false)
    const [linkError, setLinkError] = useState(false)
    const resendTarget = pendingConfirmEmail || (linkError ? (signupEmail.trim() || loginEmail.trim()) : '')
    useEffect(() => {
        if (resendCooldown <= 0) return
        const t = setTimeout(() => setResendCooldown((s) => s - 1), 1000)
        return () => clearTimeout(t)
    }, [resendCooldown])

    const handleResendConfirmation = async () => {
        if (linkError && !resendTarget) { setStatus({ msg: 'Enter your email above, then resend.', type: 'error' }); return }
        if (!resendTarget || resending || resendCooldown > 0) return
        setResending(true)
        try {
            const viaServer = await postAuthEmail('resend-confirmation', { email: resendTarget, redirectTo: confirmRedirectUrl() })
            if (viaServer) {
                if (viaServer.ok) setStatus({ msg: `Confirmation email re-sent to ${resendTarget}. It can take a few minutes — check spam too.`, type: 'ok' })
                else setStatus({ msg: viaServer.message || 'Could not resend the email. Try again.', type: 'error' })
                return
            }
            const { error } = await supabase.auth.resend({
                type: 'signup',
                email: resendTarget,
                options: { emailRedirectTo: confirmRedirectUrl() },
            })
            if (error) {
                console.error('[auth] resend confirmation failed:', error.status, error.message)
                setStatus({ msg: signupErrorMessage(error), type: 'error' })
            } else {
                setStatus({ msg: `Confirmation email re-sent to ${resendTarget}. It can take a few minutes — check spam too.`, type: 'ok' })
            }
        } catch (e) {
            setStatus({ msg: e?.message || 'Could not resend the email. Try again.', type: 'error' })
        } finally {
            setResending(false)
            setResendCooldown(RESEND_COOLDOWN_S)
        }
    }

    // A confirmation link that failed (expired / already used) lands back
    // here with the error in the URL hash — surface it instead of a blank page.
    useEffect(() => {
        const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
        const desc = hash.get('error_description')
        if (desc) {
            setLinkError(true)
            setStatus({ msg: `${desc.replace(/\+/g, ' ')}. Request a new link below or sign in.`, type: 'error' })
            window.history.replaceState(null, '', window.location.pathname + window.location.search)
        }
    }, [])

    const [resetSending, setResetSending] = useState(false)
    const handleForgotPassword = async () => {
        if (resetSending) return
        if (!loginEmail) { setStatus({ msg: 'Enter your email first.', type: 'error' }); return }
        setResetSending(true)
        setStatus({ msg: 'Sending reset link…', type: '' })
        try {
            const { error } = await supabase.auth.resetPasswordForEmail(loginEmail, {
                redirectTo: `${window.location.origin}/auth`,
            })
            setStatus(error
                ? { msg: error.message, type: 'error' }
                : { msg: 'Password reset email sent! Check your inbox.', type: 'ok' }
            )
        } catch (e) {
            setStatus({ msg: e?.message || 'Could not send the reset email. Try again.', type: 'error' })
        } finally {
            setResetSending(false)
        }
    }

    const handleGoogleLogin = async () => {
        setLoading(true)
        clearStatus()
        // Fires before the OAuth redirect navigates away — posthog batches to
        // localStorage so it still flushes. Covers both Google signup and login.
        track(EVENTS.GOOGLE_LOGIN, { method: 'google' })
        const { error } = await supabase.auth.signInWithOAuth({
            provider: 'google',
            options: {
                redirectTo: `${window.location.origin}/`,
            },
        })
        if (error) {
            setStatus({ msg: error.message, type: 'error' })
            setLoading(false)
        }
        // On success, Supabase redirects to Google — no need to setLoading(false)
    }

    const isLogin = tab === 'login'
    const switchTab = (t) => { setTab(t); clearStatus() }

    return (
        <>
            <Navbar />
            <PageContainer width="sm" className="auth-page">
                <PageHeader
                    section="me"
                    title={isLogin ? 'Sign in' : 'Create your account'}
                    subtitle="Auto Apply, interview prep and referrals"
                />

                <div className="auth-card">
                    {/* Primary: Google */}
                    <button className="google-btn auth-google" onClick={handleGoogleLogin} disabled={loading} type="button">
                        <GoogleIcon />
                        Continue with Google
                    </button>

                    <div className="or-divider">or use email</div>

                    <SmallTabs
                        idPrefix="auth"
                        label="Sign in or create an account"
                        section="me"
                        block
                        value={tab}
                        onChange={switchTab}
                        items={[{ value: 'login', label: 'Sign in' }, { value: 'signup', label: 'Create account' }]}
                    />

                    <TabPanel idPrefix="auth" value="login" active={isLogin}>
                        <form onSubmit={handleLogin} className="auth-form">
                            <div className="sys-field">
                                <label className="sys-field-label" htmlFor="auth-login-email">Email</label>
                                <input
                                    id="auth-login-email" type="email" className="input-field" placeholder="you@example.com"
                                    autoComplete="email" inputMode="email"
                                    value={loginEmail} onChange={e => setLoginEmail(e.target.value)} required
                                />
                            </div>
                            <div className="sys-field">
                                <label className="sys-field-label" htmlFor="auth-login-pw">Password</label>
                                <div className="pw-row">
                                    <input
                                        id="auth-login-pw" type={showLoginPw ? 'text' : 'password'} className="input-field"
                                        autoComplete="current-password" value={loginPw}
                                        onChange={e => setLoginPw(e.target.value)} required
                                    />
                                    <button type="button" className="icon-btn" onClick={() => setShowLoginPw(v => !v)}
                                        aria-label={showLoginPw ? 'Hide password' : 'Show password'} aria-pressed={showLoginPw}>
                                        <EyeIcon open={showLoginPw} />
                                    </button>
                                </div>
                            </div>
                            <div className="forgot-row">
                                <button type="button" className="link-btn" onClick={handleForgotPassword} disabled={resetSending || loading} aria-busy={resetSending}>
                                    {resetSending ? 'Sending reset link…' : 'Forgot password?'}
                                </button>
                            </div>
                            <button type="submit" className="sys-tone-btn is-block auth-submit" disabled={loading} aria-busy={loading || undefined}>
                                {loading && <span className="sys-spin" aria-hidden="true" />}
                                <span>{loading ? 'Signing in…' : 'Sign in'}</span>
                            </button>
                        </form>
                    </TabPanel>

                    <TabPanel idPrefix="auth" value="signup" active={!isLogin}>
                        <form onSubmit={handleSignup} className="auth-form">
                            <div className="sys-field">
                                <label className="sys-field-label" htmlFor="auth-su-name">Full name</label>
                                <input
                                    id="auth-su-name" type="text" className="input-field" placeholder="Jane Doe" autoComplete="name"
                                    value={signupName} onChange={e => setSignupName(e.target.value)} required
                                />
                            </div>
                            <div className="sys-field">
                                <label className="sys-field-label" htmlFor="auth-su-email">Email</label>
                                <input
                                    id="auth-su-email" type="email" className="input-field" placeholder="you@example.com"
                                    autoComplete="email" inputMode="email"
                                    value={signupEmail} onChange={e => setSignupEmail(e.target.value)} required
                                />
                            </div>
                            <div className="sys-field">
                                <label className="sys-field-label" htmlFor="auth-su-pw">Password</label>
                                <div className="pw-row">
                                    <input
                                        id="auth-su-pw" type={showSignupPw ? 'text' : 'password'} className="input-field"
                                        placeholder="Min. 8 characters" minLength={8} autoComplete="new-password"
                                        value={signupPw} onChange={e => setSignupPw(e.target.value)} required
                                    />
                                    <button type="button" className="icon-btn" onClick={() => setShowSignupPw(v => !v)}
                                        aria-label={showSignupPw ? 'Hide password' : 'Show password'} aria-pressed={showSignupPw}>
                                        <EyeIcon open={showSignupPw} />
                                    </button>
                                </div>
                                <PwStrengthBar password={signupPw} />
                            </div>
                            <div className="sys-field">
                                <label className="sys-field-label" htmlFor="auth-su-company">Current company</label>
                                <CompanyAutocomplete id="auth-su-company" value={signupCompany} onChange={setSignupCompany} placeholder="e.g. Google" required />
                            </div>
                            <div className="sys-field">
                                <label className="sys-field-label" htmlFor="auth-su-pos">Your role</label>
                                <input
                                    id="auth-su-pos" type="text" className="input-field" placeholder="e.g. Software Engineer" required
                                    autoComplete="organization-title"
                                    value={signupPosition} onChange={e => setSignupPosition(e.target.value)}
                                />
                            </div>
                            <div className="sys-field">
                                <label className="sys-field-label" htmlFor="auth-su-yoe">Years of experience</label>
                                <input
                                    id="auth-su-yoe" type="number" min={0} step={0.5} className="input-field" placeholder="e.g. 4" required
                                    inputMode="decimal"
                                    value={signupYoe} onChange={e => setSignupYoe(e.target.value)}
                                />
                                <p className="field-hint">Used to match referral requests.</p>
                            </div>
                            <button type="submit" className="sys-tone-btn is-block auth-submit" disabled={loading} aria-busy={loading || undefined}>
                                {loading && <span className="sys-spin" aria-hidden="true" />}
                                <span>{loading ? 'Creating…' : 'Create account'}</span>
                            </button>
                        </form>
                    </TabPanel>

                    {status.msg && (
                        <div className={`auth-status auth-status--${status.type}`} role="status">
                            {status.msg}
                        </div>
                    )}

                    {(pendingConfirmEmail || linkError) && (
                        <div className="forgot-row">
                            <button type="button" className="link-btn" onClick={handleResendConfirmation}
                                disabled={resending || resendCooldown > 0} aria-busy={resending || undefined}>
                                {resending ? 'Resending…'
                                    : resendCooldown > 0 ? `Resend confirmation email (${resendCooldown}s)`
                                        : 'Resend confirmation email'}
                            </button>
                        </div>
                    )}
                </div>

                <p className="auth-footer-note">
                    By continuing, you agree to our <Link className="accent-link" to="/terms">Terms</Link> &amp; <Link className="accent-link" to="/privacy">Privacy Policy</Link>.
                </p>
            </PageContainer>
        </>
    )
}

// ── Micro-icons ───────────────────────────────────────────────────────
function EyeIcon({ open }) {
    return open ? (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
            <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
            <line x1="1" y1="1" x2="23" y2="23" />
        </svg>
    ) : (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" />
        </svg>
    )
}

function GoogleIcon() {
    return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
            <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
            <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
            <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
        </svg>
    )
}
