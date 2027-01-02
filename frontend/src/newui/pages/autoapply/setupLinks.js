// Old set-up addresses -> the same thing on Profile. Pure; tested in test/newui-aapages.test.mjs.
// The server links to /autoapply/account?step=…&field=… (lib/autoapply/profileGate.js), and e-mails hold older ones.
const PANEL = { role: 'want', prefs: 'want', location: 'want', resume: 'resume', work: 'work', about: 'contact', answers: 'answers', finish: 'finish', review: 'finish', email: 'finish', consent: 'finish' }

/** Where /autoapply/account leads: { to } on Profile, or { show: 'sites' | 'stats' } for what stays on that page. */
export function setupTarget(search = '', hash = '') {
    const q = new URLSearchParams(search)
    const id = hash.replace(/^#/, '') || q.get('section') || ''
    if (/^(sites|accounts)$/.test(id)) return { show: 'sites' }
    if (id === 'stats') return { show: 'stats' }
    const out = new URLSearchParams()
    const field = q.get('field')
    const open = PANEL[q.get('step')] || PANEL[id]
    if (field) out.set('field', field)
    else if (open) out.set('open', open)
    out.set('next', 'auto')
    return { to: `/profile?${out}` }
}
/** Where Profile goes once the person has agreed. */
export const NEXT = { buy: '/autoapply/buy', auto: '/autoapply' }

const OPEN = { onboarding: 'finish', consent: 'finish', email: 'finish', resume: 'resume', prefs: 'want', titles: 'want', locations: 'want', experience_years: 'want', education: 'study' }
const FIELD = { name: 'fields.first_name', location: 'fields.city' }
/** The place on Profile for the first thing a batch waits for. Items are keys, or { key, label, fix }. */
export function fixFor(missing) {
    const m = (Array.isArray(missing) ? missing : [])[0]
    const key = typeof m === 'object' && m ? m.key : m
    if (!key) return '/profile?open=finish'
    return OPEN[key] ? `/profile?open=${OPEN[key]}` : `/profile?field=${encodeURIComponent(FIELD[key] || (key.includes('.') ? key : `fields.${key}`))}`
}
export const missingText = (missing) => (Array.isArray(missing) ? missing : []).map((m) => (typeof m === 'object' && m ? m.label || m.key : String(m))).filter(Boolean)
