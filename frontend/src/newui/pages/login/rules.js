// What the sign-in page says and when. No network, no React: test/newui-account.test.mjs runs these.
const MAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i
const TYPO = { 'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmal.com': 'gmail.com', 'gmail.co': 'gmail.com', 'gmail.con': 'gmail.com', 'yaho.com': 'yahoo.com', 'yahoo.con': 'yahoo.com', 'hotmal.com': 'hotmail.com', 'outlok.com': 'outlook.com' }
const INBOX = {
    'gmail.com': ['Gmail', 'https://mail.google.com/'], 'yahoo.com': ['Yahoo Mail', 'https://mail.yahoo.com/'], 'yahoo.co.in': ['Yahoo Mail', 'https://mail.yahoo.com/'],
    'outlook.com': ['Outlook', 'https://outlook.live.com/mail/'], 'hotmail.com': ['Outlook', 'https://outlook.live.com/mail/'],
}
const domain = (email) => String(email || '').split('@')[1]?.toLowerCase()

/** "asha@gmial.com" -> "asha@gmail.com", else null. */
export const typoFix = (email) => (Object.hasOwn(TYPO, domain(email) || '') ? `${email.split('@')[0]}@${TYPO[domain(email)]}` : null)
/** [name, address] of the web inbox, else null. */
export const inboxOf = (email) => (Object.hasOwn(INBOX, domain(email) || '') ? INBOX[domain(email)] : null)

/** The message under a field, or '' when it is fine. */
export const PROBLEM = {
    name: (v) => (v.trim() ? '' : 'Enter your name.'),
    email: (v) => (!v.trim() ? 'Enter your email.' : MAIL.test(v.trim()) ? '' : 'This email looks incomplete. It should look like name@example.com.'),
    pw: (v) => (v ? '' : 'Enter your password.'),
    newPw: (v) => (v.length >= 8 ? '' : v ? `Use at least 8 characters. This one has ${v.length}.` : 'Choose a password with at least 8 characters.'),
}

const OFFLINE = 'No connection. Check your internet and try again.'
const isOffline = (e) => e?.name === 'AuthRetryableFetchError' && !(Number(e.status) >= 500) || /failed to fetch|networkerror|load failed/i.test(e?.message || '')
const isRate = (e) => e?.status === 429 || /rate limit/i.test(e?.message || '')

/** What went wrong at sign in: { kind: 'confirm' | 'wrong' | 'other', text }. Supabase does not say which of email and password is wrong. */
export function signInProblem(error) {
    const msg = error?.message || ''
    if (/email not confirmed/i.test(msg)) return { kind: 'confirm', text: 'Confirm your email first.' }
    if (error?.code === 'invalid_credentials' || /invalid login credentials/i.test(msg)) return { kind: 'wrong', text: 'The email or password is not right.' }
    return { kind: 'other', text: mailProblem(error) }
}

/** Errors of sign up, resend and reset. */
export function mailProblem(error) {
    const msg = error?.message || ''
    if (isOffline(error)) return OFFLINE
    if (isRate(error)) return 'Too many tries. Wait a few minutes, or continue with Google.'
    if (/sending (confirmation|magic link)? ?email|smtp|not authorized/i.test(msg)) return 'We could not send the email. Try again in a few minutes, or continue with Google.'
    return msg || 'Something went wrong. Try again.'
}

/** A failed link comes back as /auth#error_description=...  */
export function linkProblem(hash) {
    const d = new URLSearchParams(String(hash || '').replace(/^#/, '')).get('error_description')
    return d ? `${d.replace(/\+/g, ' ').replace(/\.$/, '')}.` : ''
}
