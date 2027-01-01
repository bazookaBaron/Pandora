// Facts of the Auto Apply page, worked out from the server's answers. Pure; tested in test/newui-autoapply.test.mjs.
import { board, count, rupees } from '../jobs/format.js'

export const ACTIVE = ['paid', 'shortlisting', 'review', 'running', 'paused', 'waiting_supply', 'waiting_profile', 'waiting_funds']
export const isActive = (b) => ACTIVE.includes(b?.status)
const PAUSABLE = ACTIVE.filter((s) => s !== 'paused')
export const canPause = (b) => PAUSABLE.includes(b?.status)
/** Only batches paid from the wallet can be stopped. */
export const canStop = (b) => isActive(b) && b.rate_paise != null

export const LANE = { wait: 'Waiting', fill: 'Filling', sent: 'Sent', not: 'Not sent' }
const WORKING = { claimed: 'Opening the form', running: 'Filling in the form', waiting_code: 'Reading the emailed code', submitting: 'Sending' }
const ENDED = ['skipped', 'failed', 'removed', 'cancelled']
export const laneOf = (status) => (status === 'applied' ? 'sent' : WORKING[status] ? 'fill' : ENDED.includes(status) || status === 'not_sent' ? 'not' : 'wait')
export const doing = (t) => WORKING[t.status] || ''

const PROFILE = { to: '/autoapply/account', label: 'Add it to your profile' }
// code -> [whole sentence, short form, what the person can do: 'profile' | 'job']
const WHY = {
    unanswered_required: ['The form needed something that is not in your profile.', 'Missing from your profile', 'profile'],
    presubmit_failed: ['The form had a required question we could not answer.', 'A question without an answer', 'profile'],
    captcha: ['The site asked for a human check that only you can pass.', 'Human check', 'job'],
    sso: ['This employer takes applications only after a sign-in of your own.', 'Needs your sign-in', 'job'],
    unsupported_flow: ['We cannot fill in this site’s form yet.', 'Form not supported yet', 'job'],
    code_sent_to_user: ['The site sent its code to your own inbox, where we cannot read it.', 'Code went to your inbox', 'job'],
    verify_unconfirmed: ['We pressed send, but the site never confirmed it.', 'Not confirmed by the site', 'job'],
    needs_you_expired: ['A question from this form stayed open too long.', 'Question left open', 'profile'],
    expired: ['A question from this form stayed open too long.', 'Question left open', 'profile'],
    closed: ['The employer closed this job before we could send it.', 'Job closed'],
    already_applied: ['You had already applied to this job.', 'Already applied'],
    already_applied_on_site: ['You had already applied to this job on the employer’s site.', 'Already applied'],
    done_by_user: ['You applied to this one yourself.', 'You applied yourself'],
    dismissed: ['You dismissed it.', 'You dismissed it'],
    removed_by_user: ['You removed it from the batch.', 'You removed it'],
    batch_cancelled: ['You stopped this batch before it was sent.', 'You stopped it'],
    batch_refunded: ['This batch was refunded.', 'Batch refunded'],
    blocked_company: ['You asked us not to apply to this company.', 'Company you blocked'],
    low_score: ['It matched you less well than the score you chose.', 'Weak match'],
    daily_cap: ['The daily limit was reached.', 'Daily limit reached'],
    company_cap: ['You have reached this week’s limit for this company.', 'Company limit this week'],
    site_budget: ['This site takes only so many applications a day.', 'Site limit today'],
    page_not_ready: ['The site did not load in time.', 'Site did not load'],
    tenant_deferred: ['The site was having trouble.', 'Site trouble'],
}
WHY.job_closed = WHY.closed
const sentence = (code) => { const t = String(code).replace(/_/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1) }
/** Why one was not sent: { text, short, fix: { to | href, label } | null } */
export function why(t) {
    const known = WHY[t.reason_code]
    const [text, short, act] = known || (t.message ? [t.message, t.message] : t.reason_code ? [`${sentence(t.reason_code)}.`, sentence(t.reason_code)] : ['We could not send this one.', 'Could not be sent'])
    return { text, short, fix: act === 'profile' ? PROFILE : act === 'job' && t.url ? { href: t.url, label: 'Apply yourself' } : null }
}

const webUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null)
const shape = (b, t) => ({ ...t, batch: b.id, lane: laneOf(t.status), url: webUrl(t.apply_url), via: board(t.ats) })
const fromCart = (b, j) => ({
    id: `job:${j.key}`, batch: b.id, company: j.company, title: j.title, city: j.location || '', status: j.state === 'not_sent' ? 'not_sent' : 'queued', reason_code: null, message: j.message, url: webUrl(j.url), via: board(j.source),
    updated_at: null, lane: j.state === 'not_sent' ? 'not' : 'wait',
})
const newest = (f) => (x, y) => Date.parse(y[f] || 0) - Date.parse(x[f] || 0)

/**
 * The four lanes of one batch. `jobs`: the chosen jobs of a cart batch (GET /api/cart/batches/:id), for those without an application yet.
 * A row can say "running" long after its helper died; the server counts only the ones really at work (live.buckets.applying), so the rest wait.
 */
export function lanes(detail, jobs) {
    const b = detail?.batch || {}
    const cart = new Map((jobs || []).filter((j) => j.task_id).map((j) => [j.task_id, j]))
    const all = (detail?.tasks || []).map((t) => shape(b, t)).map((t) => (cart.has(t.id) ? { ...t, city: cart.get(t.id).location || '' } : t))
    for (const j of jobs || []) if (!j.task_id) all.push(fromCart(b, j))
    const out = { wait: [], fill: [], sent: [], not: [] }
    for (const t of all) out[t.lane].push(t)
    out.fill.sort(newest('updated_at'))
    const stale = out.fill.splice(detail?.live?.buckets?.applying ?? out.fill.length).map((t) => ({ ...t, lane: 'wait', status: 'queued' }))
    out.wait.unshift(...stale)
    out.sent.sort(newest('submitted_at'))
    out.not.sort(newest('updated_at'))
    return out
}

/** The server's numbers (rows of old batches are cleared after 30 days, the numbers stay), never below the rows shown. */
export function tally(detail, l) {
    const c = detail?.counts || {}
    const live = detail?.live?.buckets || {}
    const ended = ENDED.reduce((n, k) => n + (Number(c[k]) || 0), 0)
    return {
        wait: Math.max(l.wait.length, (live.queued || 0) + (live.needs_you || 0)),
        fill: live.applying ?? l.fill.length,
        sent: Math.max(l.sent.length, Number(c.applied) || 0),
        not: Math.max(l.not.length, ended),
    }
}
export const sizeOf = (b) => Number(b?.credits_total ?? b?.pack_size) || 0
/** Places of an open batch for which no job is chosen yet. */
export const toChoose = (b, n) => (isActive(b) && !b.cart_request ? Math.max(0, sizeOf(b) - n.sent - n.fill - n.wait) : 0)

// ── names and times ──
const DAY = 864e5
const day0 = (t) => new Date(t).setHours(0, 0, 0, 0)
export const time = (t) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toLowerCase()
export function day(t, now = Date.now()) {
    const d = Math.round((day0(now) - day0(t)) / DAY)
    return d <= 0 ? 'Today' : d === 1 ? 'Yesterday' : new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(d > 300 ? { year: 'numeric' } : {}) })
}
/** "today 1:05 am", "30 Dec 4:10 pm" */
export const when = (t, now) => { const d = day(t, now); return `${/^[TY]/.test(d) ? d.toLowerCase() : d} ${time(t)}` }
export const startedAt = (b) => b.purchased_at || b.created_at

/** id -> "Batch 12": counted from the first one. The list stops at 100, so with more than that the date is the name. */
export function batchNames(batches) {
    const many = batches.length >= 100
    return new Map(batches.map((b, i) => [b.id, many ? `Batch of ${when(startedAt(b))}` : `Batch ${batches.length - i}`]))
}
/** Word used on this page for what the server calls a run. */
export const plain = (s) => String(s || '').replace(/\bruns\b/g, 'batches').replace(/\brun\b/g, 'batch').replace(/ Open Needs you to fill one short form\./, '')

export const initials = (s) => {
    const w = String(s || '').replace(/^The /i, '').split(/\s+/).map((x) => x.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean)
    return w.length ? (w[0][0] + (w[1]?.[0] || w[0][1] || '')).toUpperCase() : '?'
}

// ── header ──
export function headline(batches) {
    const live = batches.filter(isActive)
    const n = live.reduce((s, b) => s + (b.live?.buckets?.applying || 0), 0)
    if (n) return { sign: 'fill', text: `Filling ${n} now` }
    if (!live.length) return { text: 'Nothing running' }
    const order = ['waiting_funds', 'waiting_profile', 'running', 'review', 'paid', 'shortlisting', 'waiting_supply', 'paused']
    const b = [...live].sort((x, y) => order.indexOf(x.status) - order.indexOf(y.status))[0]
    const queued = (b.live?.buckets?.queued || 0) > 0
    const text = { waiting_funds: 'Wallet empty', waiting_profile: 'Needs your details', running: queued ? 'Next ones are waiting' : 'Looking for jobs', review: 'Starting', paid: 'Starting', shortlisting: b.cart_request ? 'Starting' : 'Picking jobs', waiting_supply: 'Waiting for new jobs', paused: 'Paused' }[b.status]
    return { sign: ['waiting_funds', 'waiting_profile'].includes(b.status) ? 'todo' : 'wait', text }
}

// ── money ──
/** Price of one sent application, or null when this batch has two prices or is an old pack. */
export const priceOf = (b) => (b?.rate_paise != null && (b.rate_service_paise == null || b.rate_service_paise === b.rate_paise) ? Number(b.rate_paise) : null)
const KIND = { topup: 'Money added', adjust: 'Correction', migration: 'Credits moved to your wallet' }
/** The last money rows (GET /wallet: recent) as lines: one per batch and day, one per top-up. A row that only uses money already set aside changes nothing here. */
export function statement(recent, names, now) {
    const out = []
    const at = new Map()
    for (const r of recent || []) {
        const delta = Number(r.delta_paise) || 0
        const d = day(r.created_at, now)
        if (KIND[r.kind] || !r.batch_id) { if (delta) out.push({ id: r.id, day: d, what: KIND[r.kind] || 'Auto Apply', back: 0, delta }); continue }
        const k = `${r.batch_id} ${d}`
        let line = at.get(k)
        if (!line) { line = { id: r.id, day: d, what: names.get(r.batch_id) || 'An older batch', back: 0, delta: 0, batch: r.batch_id }; at.set(k, line); out.push(line) }
        line.delta += delta
        if (r.kind === 'release') line.back += delta
    }
    return out.filter((l) => l.delta || l.back)
}
export const signed = (paise) => (paise < 0 ? `−${rupees(-paise)}` : paise > 0 ? `+${rupees(paise)}` : rupees(0))

// ── history ──
export const endOf = (t) => t.submitted_at || t.updated_at || null
export function search(list, { q = '', state = '', company = '' }) {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return list.filter((t) => (!state || t.lane === state) && (!company || t.company === company) && words.every((w) => `${t.title} ${t.company} ${t.city || ''}`.toLowerCase().includes(w)))
}
export function byDay(list, now) {
    const out = []
    for (const t of list) {
        const d = endOf(t) ? day(endOf(t), now) : 'Before sending'
        if (out.at(-1)?.day !== d) out.push({ day: d, list: [] })
        out.at(-1).list.push(t)
    }
    return out
}

// ── set-up ──
/** What is ready before the first batch. Only the resume has a step of its own; everything else missing is the second step. */
export function setup(me, wallet, cartCount) {
    const missing = (me?.readiness?.missing || []).filter((m) => m.key !== 'resume')
    const price = wallet?.min_start_paise || 3000
    const steps = [!!me?.resume_path, !!me?.onboarding_done && !missing.length, (wallet?.balance_paise || 0) >= price, cartCount > 0]
    return { missing, steps, ready: steps.filter(Boolean).length, now: steps.indexOf(false), money: Math.floor((wallet?.balance_paise || 0) / price) }
}
export const upcoming = (list, now = Date.now()) => (list || []).filter((i) => i.starts_at && (Date.parse(i.ends_at) || Date.parse(i.starts_at) + 72e5) >= now).length
