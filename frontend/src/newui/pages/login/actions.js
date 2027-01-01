// The calls of the old sign-in page (pages/AuthPage.jsx), same endpoints and order. Only how the answer is shown is new,
// and sign up no longer asks for company, role and years: they were for referrals. /welcome asks what we need; the database leaves them blank.
import { supabase } from '../../../lib/supabase'
import { EVENTS, track } from '../../../lib/analytics'
import { mailProblem, signInProblem } from './rules'

const here = () => `${window.location.origin}/auth`

// Through our server first; null = the server says to use Supabase's own mailer, or is not reachable.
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

// supabase-js gives most errors back and throws a few
const ask = async (fn) => { try { return await fn() } catch (error) { return { error } } }

/** null when signed in, else signInProblem(). */
export async function signIn({ email, pw }) {
    const { error } = await ask(() => supabase.auth.signInWithPassword({ email: email.trim(), password: pw }))
    if (error) return signInProblem(error)
    track(EVENTS.LOGIN, { method: 'password' })
    return null
}

/** { done: 'sent' | 'unsent' | 'in' } or { taken: true } or { error }. 'unsent' = the account exists but the email did not go out. */
export async function signUp({ name, email: raw, pw }) {
    const email = raw.trim(); const full_name = name.trim()
    const server = await postAuthEmail('signup', { email, password: pw, full_name, redirectTo: here() })
    if (server) {
        if (server.error === 'email_exists') return { taken: true }
        if (!server.ok && server.error !== 'send_failed') return { error: server.message || 'Could not create the account. Try again.' }
        track(EVENTS.SIGNUP, { method: 'password' })
        return { done: server.ok ? 'sent' : 'unsent' }
    }
    const { data, error } = await ask(() => supabase.auth.signUp({ email, password: pw, options: { emailRedirectTo: here(), data: { full_name } } }))
    if (error) return /already registered/i.test(error.message || '') ? { taken: true } : { error: mailProblem(error) }
    // an address that is already registered gets a made-up success: a user without identities, and no email
    if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) return { taken: true }
    track(EVENTS.SIGNUP, { method: 'password' })
    return { done: data?.session ? 'in' : 'sent' }
}

/** '' when sent, else the message. */
export async function resendConfirmation(email) {
    const server = await postAuthEmail('resend-confirmation', { email, redirectTo: here() })
    if (server) return server.ok ? '' : server.message || 'Could not send the email. Try again.'
    const { error } = await ask(() => supabase.auth.resend({ type: 'signup', email, options: { emailRedirectTo: here() } }))
    return error ? mailProblem(error) : ''
}

export async function sendReset(email) {
    const { error } = await ask(() => supabase.auth.resetPasswordForEmail(email, { redirectTo: here() }))
    return error ? mailProblem(error) : ''
}

/** Leaves for Google; comes back to "/", where App opens the remembered page. */
export async function google() {
    track(EVENTS.GOOGLE_LOGIN, { method: 'google' })
    const { error } = await ask(() => supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${window.location.origin}/` } }))
    return error ? mailProblem(error) : ''
}

export async function saveNewPassword(password) {
    const { error } = await ask(() => supabase.auth.updateUser({ password }))
    return error ? mailProblem(error) : ''
}
