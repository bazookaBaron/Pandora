import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Copy } from 'lucide-react'
import Navbar from '../../components/Navbar'
import { ErrorState, LoadingState } from '../../components/shared/states'
import { useAutoApplyMe } from '../../lib/useAutoApply'
import { AUTO_APPLY } from '../../../config/tiers.js'
import './autoapply.css'
import { toast } from '../../lib/toast'
import { FieldError, ListCombo, validateOrgName } from './inputs'
import { SCHEMA_BY_KEY, pageOfQuestion } from '../../../lib/autoapply/setupOptions.js'

// ── shared bits for every AutoApply screen ──────────────────────────

export const rupees = (paise) => `₹${Math.round((Number(paise) || 0) / 100).toLocaleString('en-IN')}`
export const num = (n) => (Number(n) || 0).toLocaleString('en-IN')

export function fmtDate(iso, withTime = true) {
    if (!iso) return '—'
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return '—'
    return d.toLocaleString('en-IN', withTime
        ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
        : { day: 'numeric', month: 'short', year: 'numeric' })
}

export function fmtAgo(iso) {
    if (!iso) return ''
    const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000)
    if (Number.isNaN(s)) return ''
    if (s < 60) return 'just now'
    if (s < 3600) return `${Math.floor(s / 60)} min ago`
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`
    return `${Math.floor(s / 86400)} d ago`
}

export const PACK_SIZES = [50, 100]

// Prices come from the API (GET /me -> config.packs, what the server charges); before /me has
// loaded, or when signed out (pricing page), the same shared config/tiers.js the server reads.
export function packPrice(config, kind, size) {
    const fromApi = config?.packs?.[kind]?.[size] ?? config?.packs?.[kind]?.[String(size)]
    if (fromApi != null) return Number(fromApi)
    const fallback = AUTO_APPLY.packs?.[kind]?.[size]
    return Number.isInteger(fallback) ? fallback : null
}

export const PACK_KINDS = {
    service: {
        name: 'Service-based companies',
        short: 'Service',
        blurb: 'IT services, consulting and outsourcing firms.',
    },
    product: {
        name: 'Product-based companies',
        short: 'Product',
        blurb: 'Companies that build their own products.',
    },
}

// ── status pills ────────────────────────────────────────────────────
// tones follow the semantic group in autoapply.css: pop = active, green = done, warm = needs you,
// amber = waiting, muted = history, red = failed
const BATCH_STATUS = {
    pending_payment: ['Awaiting payment', 't-muted'],
    paid: ['Paid', 't-pop', true],
    shortlisting: ['Shortlisting', 't-pop', true],
    review: ['In review', 't-amber'],
    running: ['Running', 't-pop', true],
    paused: ['Paused', 't-amber'],
    waiting_supply: ['Waiting for jobs', 't-amber'],
    waiting_profile: ['Waiting for your profile', 't-warm'],
    waiting_funds: ['Wallet empty', 't-warm'],
    completed: ['Completed', 't-green'],
    finished_partial: ['Finished early', 't-green'],
    expired: ['Expired', 't-muted'],
    refund_due: ['Refund pending', 't-warm'],
    refunding: ['Refund in progress', 't-warm'],
    refunded: ['Refunded', 't-muted'],
    cancelled: ['Cancelled', 't-muted'],
}

const TASK_STATUS = {
    shortlisted: ['Shortlisted', 't-amber'],
    removed: ['Removed', 't-muted'],
    queued: ['Queued', 't-amber'],
    claimed: ['Starting', 't-pop', true],
    running: ['Applying', 't-pop', true],
    waiting_code: ['Waiting for code', 't-amber', true],
    submitting: ['Submitting', 't-pop', true],
    applied: ['Applied', 't-green'],
    skipped: ['Skipped', 't-muted'],
    failed: ['Failed', 't-red'],
    needs_you: ['Answers needed', 't-warm'],
    cancelled: ['Cancelled', 't-muted'],
}

export const TASK_STATUS_ORDER = Object.keys(TASK_STATUS)

/** batch status -> segment tone (tone-* class in autoapply.css) */
const BATCH_TONE = {
    paid: 'active', shortlisting: 'active', running: 'active', review: 'waiting', paused: 'waiting', waiting_supply: 'waiting',
    waiting_profile: 'attention', waiting_funds: 'attention', refund_due: 'attention', refunding: 'attention', completed: 'success', finished_partial: 'success',
}
export const batchTone = (status) => BATCH_TONE[status] || 'history'

// ── section header: icon chip + title + optional count / action, coloured by tone ──
export function SectionHead({ icon: Icon, title, tone = 'history', count, sub, action, id, as: H = 'h2' }) {
    return (
        <div className={`aa-sec-head tone-${tone}`}>
            {Icon && <span className="aa-sec-icon" aria-hidden="true"><Icon size={15} strokeWidth={2.2} /></span>}
            <H id={id} className="aa-sec-title">{title}</H>
            {count != null && <span className="aa-sec-count">{num(count)}</span>}
            {action && <span className="aa-sec-action">{action}</span>}
            {sub && <p className="aa-sec-sub">{sub}</p>}
        </div>
    )
}

// ── stat tile (Overview key numbers) ──
export function StatTile({ icon: Icon, label, value, hint, tone = 'history', to }) {
    const has = Number(value) > 0
    const body = (
        <>
            <span className="aa-tile-top">
                <span className="aa-tile-label">{label}</span>
                {Icon && <Icon size={16} className="aa-tile-icon" aria-hidden="true" />}
            </span>
            <span className="aa-tile-value">{value == null ? '—' : num(value)}</span>
            {hint && <span className="aa-tile-hint">{hint}</span>}
        </>
    )
    const cls = `aa-tile tone-${tone}${has ? ' has-value' : ''}`
    return to ? <Link to={to} className={cls}>{body}</Link> : <div className={cls}>{body}</div>
}

// ── stacked bucket bar: applied / applying / needs you / queued out of the batch total ──
const BAR_ORDER = [['applied', 'Applied'], ['applying', 'Applying'], ['needs_you', 'Answers needed'], ['queued', 'Queued']]
export function StackBar({ buckets = {}, total = 0, legend = false }) {
    const sum = BAR_ORDER.reduce((n, [k]) => n + (Number(buckets[k]) || 0), 0)
    const denom = Math.max(Number(total) || 0, sum, 1)
    const label = BAR_ORDER.map(([k, l]) => `${num(buckets[k] || 0)} ${l.toLowerCase()}`).join(', ')
    return (
        <div className="aa-stack" style={{ gap: 6 }}>
            <div className="aa-stackbar" role="img" aria-label={`${label} of ${num(total)}`}>
                {BAR_ORDER.map(([k]) => (Number(buckets[k]) > 0 ? <span key={k} className={`b-${k}`} style={{ width: `${(buckets[k] / denom) * 100}%` }} /> : null))}
            </div>
            {legend && (
                <ul className="aa-legend" aria-hidden="true">
                    {BAR_ORDER.filter(([k]) => Number(buckets[k]) > 0).map(([k, l]) => <li key={k}><i className={`b-${k}`} />{l} {num(buckets[k])}</li>)}
                </ul>
            )}
        </div>
    )
}

// ── empty-state illustrations (decorative, currentColor; tone via the wrapper) ──
const ART = {
    inbox: <><rect x="10" y="18" width="44" height="30" rx="4" /><path d="M10 34h12l4 6h12l4-6h12" /><path d="M24 12l8-6 8 6" /></>,
    batches: <><rect x="12" y="10" width="40" height="44" rx="4" /><path d="M20 22h24M20 30h24M20 38h14" /><circle cx="46" cy="44" r="7" /><path d="M43 44l2 2 4-4" /></>,
    accounts: <><rect x="14" y="26" width="36" height="26" rx="4" /><path d="M22 26v-6a10 10 0 0 1 20 0v6" /><circle cx="32" cy="38" r="3" /><path d="M32 41v4" /></>,
    search: <><circle cx="28" cy="28" r="13" /><path d="M38 38l12 12" /><path d="M22 28h12" /></>,
    jobs: <><rect x="10" y="20" width="44" height="30" rx="4" /><path d="M24 20v-5a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v5" /><path d="M10 32h44" /></>,
    stats: <><path d="M12 52h40" /><rect x="16" y="34" width="7" height="14" rx="1" /><rect x="29" y="24" width="7" height="24" rx="1" /><rect x="42" y="14" width="7" height="34" rx="1" /></>,
}
export function EmptyArt({ kind = 'batches', tone = 'history', size = 56 }) {
    return (
        <span className={`aa-empty-art tone-${tone}`} aria-hidden="true">
            <svg width={size} height={size} viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                {ART[kind] || ART.batches}
            </svg>
        </span>
    )
}
export const taskStatusLabel = (s) => (TASK_STATUS[s] || [s])[0]
export const ACTIVE_BATCH = ['paid', 'shortlisting', 'review', 'running', 'paused', 'waiting_supply', 'waiting_profile', 'waiting_funds']

// ── profile gate (missing items from /me profile_check, aa_batches.waiting_detail or a 'profile' needs-you item) ──
// missing key -> SetupPage step that fixes it (fields.* / facts.* / profile items are on the answers step)
const STEP_FOR = { onboarding: 'finish', consent: 'finish', resume: 'resume', email: 'finish', prefs: 'role', titles: 'role', locations: 'role', experience_years: 'role',
    name: 'about', phone: 'about', location: 'about', current_company: 'work', current_title: 'work', education: 'work' }
export const setupStepFor = (key) => STEP_FOR[key] || (SCHEMA_BY_KEY.get(key) ? pageOfQuestion(SCHEMA_BY_KEY.get(key)) : 'about')
export function setupLinkFor(missing) {
    const first = Array.isArray(missing) && missing[0]
    const key = first && (typeof first === 'object' ? first.key : first)
    return key ? `/autoapply/account?step=${setupStepFor(key)}` : '/autoapply/account'
}
const missingLabel = (m) => (typeof m === 'object' && m ? m.label || m.key : String(m))

export function ProfileMissing({ missing, lead = 'Profile incomplete. Missing:', cta = 'Complete your profile', style }) {
    const list = Array.isArray(missing) ? missing : []
    return (
        <div className="aa-note is-warn aa-stack" style={style} role="status">
            <span>{lead}</span>
            {list.length > 0 && (
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {list.map((m, i) => <li key={(m && m.key) || i}>{missingLabel(m)}</li>)}
                </ul>
            )}
            <div><Link to={setupLinkFor(list)} className="aa-btn is-primary">{cta}</Link></div>
        </div>
    )
}

// ── readiness score (/me readiness: same items as the gate, as a percentage) ──
export function ReadinessCard({ readiness, title = 'Profile readiness', compact = false, style }) {
    if (!readiness) return null
    const { ok, pct = 0, missing = [] } = readiness
    return (
        <section className={`aa-card${ok ? '' : ' is-warm'}`} style={style} aria-labelledby="aa-ready-h">
            <div className="aa-spread" style={{ alignItems: 'baseline' }}>
                <h2 id="aa-ready-h" className="aa-h2" style={{ margin: 0 }}>{title}</h2>
                <span className="aa-stat-value" style={{ fontSize: '1.3rem' }}>{pct}% ready</span>
            </div>
            <div className="aa-progress" role="progressbar" aria-label="Profile readiness" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} style={{ marginTop: 10 }}>
                <span style={{ width: `${pct}%` }} />
            </div>
            {ok ? (
                <p className="aa-muted" style={{ margin: '8px 0 0' }}>Profile complete.</p>
            ) : (
                <>
                    <p className="aa-muted" style={{ margin: '10px 0 6px' }}>
                        {missing.length} item{missing.length === 1 ? '' : 's'} left:
                    </p>
                    <ul className="aa-list" style={{ margin: 0 }}>
                        {(compact ? missing.slice(0, 5) : missing).map((m) => (
                            <li key={m.key} className="aa-spread" style={{ padding: '6px 0', borderBottom: '1px solid var(--subtle)', gap: 10 }}>
                                <span>{m.label}</span>
                                <Link to={m.fix || `/autoapply/account?step=${setupStepFor(m.key)}`} className="aa-btn" aria-label={`Fix: ${m.label}`}>Fix</Link>
                            </li>
                        ))}
                    </ul>
                    {compact && missing.length > 5 && (
                        <p className="aa-faint" style={{ margin: '6px 0 0' }}>and {missing.length - 5} more · <Link to={setupLinkFor(missing)} style={{ color: 'var(--pop)' }}>open setup</Link></p>
                    )}
                </>
            )}
        </section>
    )
}

// ── must-apply companies (<= 10; the server trims / validates again) ──
export const MUST_MAX = 10
export const MUST_MAX_LEN = 80

export function MustCompaniesInput({ value, onChange, suggestions = [], query, onQuery, disabled, idPrefix = 'must' }) {
    const list = Array.isArray(value) ? value : []
    const full = list.length >= MUST_MAX
    const [err, setErr] = useState('')
    function add(raw) {
        const name = String(raw || '').replace(/\s+/g, ' ').trim()
        if (!name || full || list.some((c) => c.toLowerCase() === name.toLowerCase())) { onQuery(''); setErr(''); return }
        const e = validateOrgName(name, { max: MUST_MAX_LEN, label: 'company name' })
        if (e) { setErr(e); return }
        setErr('')
        onChange([...list, name])
        onQuery('')
    }
    return (
        <div className="aa-stack" style={{ gap: 8 }}>
            {list.length > 0 && (
                <div className="aa-chips" aria-label="Must-apply companies">
                    {list.map((c) => (
                        <span key={c} className="aa-chip">
                            {c}
                            <button type="button" className="aa-chip-x" onClick={() => onChange(list.filter((x) => x !== c))} disabled={disabled} aria-label={`Remove ${c}`}
                                style={{ marginLeft: 6, background: 'none', border: 0, color: 'inherit', cursor: 'pointer', padding: 0 }}>×</button>
                        </span>
                    ))}
                </div>
            )}
            <div className="aa-row" style={{ gap: 8, alignItems: 'flex-start' }}>
                <div style={{ flex: '1 1 220px', minWidth: 0 }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(query) } }}>
                    <ListCombo id={`${idPrefix}-input`} value={query} onChange={(v) => { onQuery(v.replace(/,/g, '')); setErr('') }} options={suggestions} maxLength={MUST_MAX_LEN}
                        placeholder={full ? `Up to ${MUST_MAX} companies` : 'Type a company, e.g. Stripe'} invalid={!!err} describedBy={err ? `${idPrefix}-err` : undefined} />
                </div>
                <button type="button" className="aa-btn" onClick={() => add(query)} disabled={disabled || full || !String(query || '').trim()}>Add</button>
            </div>
            <FieldError id={`${idPrefix}-err`} msg={err} />
            <div className="field-hint">{list.length} / {MUST_MAX} · We apply here first when they have a job that fits. Not listed? Type it and add it anyway.</div>
        </div>
    )
}

function Pill({ map, status }) {
    const [label, tone, live] = map[status] || [String(status || 'unknown').replace(/_/g, ' '), 't-muted']
    return (
        <span className={`aa-pill ${tone}`}>
            {live && <span className="aa-dot" aria-hidden />}
            {label}
        </span>
    )
}
export const BatchStatusPill = ({ status }) => <Pill map={BATCH_STATUS} status={status} />
export const TaskStatusPill = ({ status }) => <Pill map={TASK_STATUS} status={status} />

// reason_code -> human sentence (unknown codes are shown de-snaked)
const REASONS = {
    done_by_user: 'You applied yourself',
    dismissed: 'Dismissed',
    expired: 'Timed out waiting for you',
    already_applied: 'Already applied earlier',
    closed: 'Job is closed',
    job_closed: 'Job is closed',
    captcha: 'Blocked by a captcha',
    sso: 'Needs a social sign-in',
    blocked_company: 'Company is on your blocked list',
    low_score: 'Below your minimum match score',
    daily_cap: 'Daily limit reached, will retry',
    company_cap: 'Company limit reached this week',
    site_budget: 'Site busy today, will retry',
    batch_cancelled: 'Pack stopped',
    removed_by_user: 'You removed it',
    page_not_ready: 'Site was slow to load, will retry',
    tenant_deferred: 'Site having trouble, will retry later',
    unsupported_flow: 'Site flow we cannot automate yet',
    code_sent_to_user: 'The site emailed a security code to you, so we could not submit. Not charged',
    verify_unconfirmed: 'Submitted, no confirmation seen',
    already_applied_on_site: 'Already applied on the site',
    presubmit_failed: 'A required question could not be answered',
    unanswered_required: 'Needed a detail missing from your profile. Not charged',
}
export const reasonText = (code) => (code ? REASONS[code] || code.replace(/_/g, ' ') : '')

// ── progress bar ────────────────────────────────────────────────────
export function Progress({ used = 0, total = 0, label }) {
    const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0
    return (
        <div>
            <div
                className="aa-progress"
                role="progressbar"
                aria-label={label || 'Credits used'}
                aria-valuemin={0}
                aria-valuemax={total || 0}
                aria-valuenow={used || 0}
            >
                <span style={{ width: `${pct}%` }} />
            </div>
            <div className="aa-spread aa-faint" style={{ marginTop: 5 }}>
                <span>{num(used)} / {num(total)} applied</span>
                <span>{pct}%</span>
            </div>
        </div>
    )
}

// ── copy button ─────────────────────────────────────────────────────
export function CopyButton({ text, label = 'Copy', className = 'aa-btn' }) {
    // 'idle' | 'done' | 'error' — the clipboard API rejects on insecure
    // origins, denied permission or an unfocused document
    const [state, setState] = useState('idle')
    useEffect(() => {
        if (state === 'idle') return undefined
        const t = setTimeout(() => setState('idle'), state === 'error' ? 3000 : 1600)
        return () => clearTimeout(t)
    }, [state])
    async function copy() {
        try {
            await navigator.clipboard.writeText(text || '')
            setState('done')
        } catch {
            setState('error')
            toast.error('Could not copy. Select the text and copy it manually.')
        }
    }
    const done = state === 'done'
    return (
        <button type="button" className={className} onClick={copy} disabled={!text}
            aria-label={`${label}${done ? ' (copied)' : state === 'error' ? ' (copy failed)' : ''}`}
            style={state === 'error' ? { color: 'var(--red)' } : undefined}>
            {done ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
            {done ? 'Copied' : state === 'error' ? 'Copy failed' : label}
        </button>
    )
}

// ── inline confirmation (replaces window.confirm) ──────────────────
export function InlineConfirm({ message, confirmLabel = 'Confirm', onConfirm, onCancel, busy, tone = 'danger' }) {
    return (
        <div className={`aa-confirm${tone === 'danger' ? '' : ' is-neutral'}`} role="alertdialog" aria-live="assertive" aria-label={message}>
            <p>{message}</p>
            <button type="button" className={`aa-btn ${tone === 'danger' ? 'is-danger' : 'is-primary'}`} onClick={onConfirm} disabled={busy}>
                {busy ? 'Working…' : confirmLabel}
            </button>
            <button type="button" className="aa-btn" onClick={onCancel} disabled={busy}>Keep it</button>
        </div>
    )
}

// Page shell: Navbar + main. `gate` = require an eligible (Pro/Max) account; free users see the
// upgrade card instead of `children`. The bottom tab bar (App.jsx) replaces the old sub-nav; pages
// link back to /autoapply from their PageHeader.
export function AALayout({ children, gate = false }) {
    const me = useAutoApplyMe()
    const eligible = !!me.data?.eligible
    let body = children
    if (gate) {
        if (me.isLoading) body = <LoadingState label="Loading AutoApply…" />
        else if (me.isError) body = <ErrorState err={me.error} onRetry={() => me.refetch()} title="Could not load AutoApply" />
        else if (!eligible) body = <UpgradeCard plan={me.data?.plan} />
    }
    return (
        <>
            <Navbar />
            <main className="wrap aa-wrap">
                {body}
            </main>
        </>
    )
}

export function UpgradeCard({ plan }) {
    return (
        <section className="aa-card is-warm" aria-labelledby="aa-upgrade-h">
            <h2 id="aa-upgrade-h" style={{ margin: 0, fontSize: 'var(--fs-body)', fontWeight: 600, color: 'var(--bright)' }}>
                Auto Apply needs Pro or Max
            </h2>
            <p className="aa-muted" style={{ margin: '8px 0 14px' }}>
                {plan && plan !== 'free' ? `Your plan (${plan}) does not include it.` : 'You are on the Free plan.'}
            </p>
            <Link to="/pricing" className="sys-tone-btn" style={{ '--tone': 'var(--pop)' }}>See plans</Link>
        </section>
    )
}

// ── mobile-first helpers (plan 4.3) ─────────────────────────────────
/** "Batch · 50" (wallet batches span both company kinds); legacy packs keep "Service pack · 50" */
export const packTitle = (b) => (b?.rate_paise != null || !b?.pack_kind
    ? `Run · ${num(b?.credits_total ?? b?.pack_size ?? 0)}`
    : `${PACK_KINDS[b?.pack_kind]?.short || b?.pack_kind || 'Auto Apply'} pack · ${num(b?.credits_total ?? b?.pack_size ?? 0)}`)

/** "₹12" per application from a pack price in paise (legacy packs) */
export const perApplication = (pricePaise, size) => (pricePaise != null && size > 0 ? rupees(pricePaise / size) : null)

/** matching-job count as shown on the sales / buy screens: "50+" once the pack can be filled */
export function matchShown(count, size = 50) {
    const n = Number(count) || 0
    if (n >= size) return `${size}+`
    if (n >= 50) return '50+'
    return num(n)
}

// Setup progress, remembered on this device (step id only, never answers).
const SETUP_KEY = 'aa_setup_step_v1'
export const SETUP_ORDER = ['role', 'resume', 'about', 'work', 'finish']
export const SETUP_LABELS = { role: 'Role', resume: 'Resume', about: 'About you', work: 'Work', finish: 'Finish' }
export function readSetupStep() {
    try {
        const v = window.localStorage.getItem(SETUP_KEY)
        return SETUP_ORDER.includes(v) ? v : null
    } catch { return null }
}
export function writeSetupStep(id) {
    try {
        if (id) window.localStorage.setItem(SETUP_KEY, id)
        else window.localStorage.removeItem(SETUP_KEY)
    } catch { /* private mode */ }
}

// ── wallet (sql/55): one price line for everyone, no company-kind split on the start screens ────
/** "₹30" (or "₹25–₹30" if the two rates ever differ) from config.wallet.rate_paise */
export function rateRange(config) {
    const r = config?.wallet?.rate_paise
    if (!r) return null
    const lo = Math.min(r.product, r.service)
    const hi = Math.max(r.product, r.service)
    return lo === hi ? rupees(lo) : `${rupees(lo)}–${rupees(hi)}`
}
export const PRICE_LINE = (config) => (rateRange(config) ? `${rateRange(config)} per application. You pay only when we submit` : 'You pay only when we submit')
