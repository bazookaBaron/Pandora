import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import Navbar from '../components/Navbar'
import { TIERS, CATALOG_COUNTS, applicationPricePaise, priceInrPaise, priceUsdCents } from '../../config/tiers.js'
import { useEntitlements } from '../lib/useEntitlements'
import { useGeoCurrency } from '../lib/useGeoCurrency'
import { useAuth } from '../contexts/AuthContext'
import { ErrorState } from '../components/shared/states'
import { PageContainer } from '../components/shared/Layout'
import { track, EVENTS } from '../lib/analytics'
import { track as trackUi, TRACK } from '../lib/track'
import { authPathFor } from '../lib/returnTo'
import { isStopped } from '../lib/billing'
import { useToast } from '../components/shared/Toaster'
import { startCheckout as startRazorpayCheckoutFlow } from '../lib/razorpay'
import { apiFetch } from '../lib/apiClient'
import { AUTOAPPLY_ENABLED } from '../lib/sections'
import { Segmented, Pill, Button, PageHeader, Sheet } from '../components/ui'

// ── Plans (config-driven from config/tiers.js) ──────────────────────
// Pro and Max are recurring Razorpay subscriptions: billed monthly or yearly,
// renewed automatically until cancelled. Cancelling keeps access until the end
// of the paid period. The page never renders a price until the currency is
// known (skeleton), so INR never flashes before USD.

const PLAN_META = {
    pro: { name: 'Pro', tagline: 'Everything to prepare for interviews.', cta: 'Get Pro' },
    max: { name: 'Max', tagline: 'Everything in Pro, with higher limits.', cta: 'Get Max' },
    free: { name: 'Free', tagline: 'Try it first.' },
}
const SHOWN_PLANS = ['pro', 'max', 'free']

const rupees = (paise) => `₹${Math.round((paise || 0) / 100).toLocaleString('en-IN')}`

const FAQ = [
    ['Does my plan renew automatically?', 'Yes. Pro and Max renew every month or year until you cancel. You can cancel anytime from this page and keep access until the end of the period you paid for.'],
    ['What if a payment fails?', 'You keep access for 3 days while we retry. If it still fails, you return to Free. Nothing else is charged.'],
    ['Can I switch between Pro and Max?', 'Yes. The switch takes effect at your next renewal, on the same billing period.'],
    ['Does Auto Apply come with a plan?', `No. Auto Apply is separate: ${rupees(applicationPricePaise())} per application, from your wallet. You pay only when we submit.`],
    ['Is there a free plan?', 'Yes. Free lets you browse everything and practise some questions, forever. Resume checks, referrals and system design practice need a paid plan.'],
]
const PAYMENT_FAQ = {
    INR: ['Which payment methods work?', 'Indian cards, UPI and net banking, through Razorpay.'],
    USD: ['Which payment methods work?', 'International cards, through Razorpay.'],
}

const isInf = (v) => v === Infinity || v === 'unlimited'
const dollars = (cents) => `$${((cents || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const priceOf = (plan, period, currency) => (currency === 'USD' ? priceUsdCents(plan, period) : priceInrPaise(plan, period))
const money = (amount, currency) => (currency === 'USD' ? dollars(amount) : rupees(amount))
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '')
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '')

const perOf = (period) => (period === 'yearly' ? 'year' : 'month')

// ── What each plan contains: every number comes from the plan limits and the library counts ──
const num = (v) => v.toLocaleString('en-IN')
const monthly = (v) => (isInf(v) ? 'Unlimited' : v ? `${num(v)} a month` : 'Not included')
const PLAN_ROWS = {
    pro: (l) => [
        ['DSA questions', isInf(l.dsa_catalog_visible) ? num(CATALOG_COUNTS.dsa) : num(l.dsa_catalog_visible), 'Filter by company'],
        ['System design', num(CATALOG_COUNTS.hld), `${l.hld_practice_per_month} practice reviews a month`],
        ['Low-level design', `${isInf(l.lld_catalog_visible) ? CATALOG_COUNTS.lld : l.lld_catalog_visible} problems`],
        ['Interview questions', num(CATALOG_COUNTS.interview)],
        ['Referral requests', monthly(l.referral_requests_per_month)],
        ['Resume checks', monthly(l.resume_optimizer_per_month)],
        ['AI explanations', monthly(l.ai_explanations_per_month)],
    ],
    max: (l) => [
        ['System design practice', monthly(l.hld_practice_per_month)],
        ['Referral requests', monthly(l.referral_requests_per_month)],
        ['Resume checks', monthly(l.resume_optimizer_per_month)],
        ['AI explanations', monthly(l.ai_explanations_per_month)],
    ],
    free: (l) => [
        ['DSA questions', num(l.dsa_catalog_visible)],
        ['Low-level design', `${l.lld_catalog_visible} problems`],
        ['Interview questions', `${l.interview_q_per_subcategory} per topic`],
        ['AI explanations', monthly(l.ai_explanations_per_month)],
    ],
}

function Price({ ready, children }) {
    if (!ready) return <span className="pt-skel" role="status" aria-label="Loading price" />
    return <>{children}</>
}

// ── One plan: price, what it contains, one button ─────────────────────
function PlanSection({ id, billing, currency, ready, isCurrent, status, onSubscribe, onSwitch, pending, sub }) {
    const meta = PLAN_META[id]
    const isFree = id === 'free'
    // On your own plan: the price you really pay (it can be an older one), or no price when we do not know it.
    const own = isCurrent && !isFree
    const price = own
        ? (sub?.price ? { amount: sub.price.amount, currency: sub.price.currency, period: sub.price.period } : null)
        : { amount: isFree ? 0 : priceOf(id, billing, currency), currency, period: billing }
    const comingSoon = !isFree && status && !status.configured
    const canSwitch = !isFree && !isCurrent && !!sub?.recurring && !sub.cancel_at_period_end && !sub.pending_plan && sub.plan !== 'free'

    let cta
    if (isFree) {
        cta = null
    } else if (isCurrent) {
        cta = <Button variant="secondary" size="lg" block disabled className="pt-btn">Current plan</Button>
    } else if (comingSoon) {
        cta = <Button variant="secondary" size="lg" block disabled className="pt-btn">Coming soon</Button>
    } else if (canSwitch) {
        cta = <Button variant="secondary" size="lg" block className="pt-btn" onClick={() => onSwitch(id)}>Switch to {meta.name}</Button>
    } else if (sub && sub.plan !== 'free') {
        // Legacy term, coupon or already cancelling: subscribe once it ends.
        cta = <Button variant="secondary" size="lg" block disabled className="pt-btn">After your current plan ends</Button>
    } else {
        cta = (
            <Button
                variant="secondary"
                size="lg"
                block
                className="pt-btn"
                onClick={() => onSubscribe(id)}
                disabled={!ready || !!pending}
                busy={pending === id}
                busyLabel="Opening checkout"
            >
                {meta.cta}
            </Button>
        )
    }

    return (
        <section className="pt-plan" aria-label={`${meta.name} plan`}>
            <div className="pt-plan-head">
                <h3 className="pt-name">{meta.name}</h3>
                {(price || !ready) && (
                    <p className="pt-price">
                        <Price ready={ready}>
                            {price && <><span className="pt-amount">{isFree ? (currency === 'USD' ? '$0' : '₹0') : money(price.amount, price.currency)}</span>
                                {!isFree && <span className="pt-per"> / {perOf(price.period)}</span>}</>}
                        </Price>
                    </p>
                )}
            </div>
            <p className="pt-tagline">{meta.tagline}</p>
            <dl className="pt-rows">
                {PLAN_ROWS[id](TIERS[id].limits).map(([label, value, detail]) => (
                    <div key={label}>
                        <dt>{label}{detail && <span>{detail}</span>}</dt>
                        <dd>{value}</dd>
                    </div>
                ))}
            </dl>
            {cta && <div className="pt-cta">{cta}</div>}
        </section>
    )
}

// ── Current plan panel: renewal date, status, manage / cancel ────────
function CurrentPlanPanel({ sub, onManage }) {
    const stopped = isStopped(sub)
    const name = cap(stopped ? sub.paid_plan || 'old' : sub.plan)
    const end = fmtDate(sub.current_period_end)
    let status
    let line
    if (stopped) {
        status = <Pill tone="attention" soft>Payment failed</Pill>
        line = 'Your payment did not go through, so you are on Free now. The payment company may still try to charge you. Cancel to stop that.'
    } else if (sub.status === 'past_due') {
        status = <Pill tone="attention" soft>Payment failed</Pill>
        line = `Your last payment did not go through. Access continues until ${fmtDate(sub.grace_until) || end}, then you move to Free unless a retry succeeds.`
    } else if (sub.cancel_at_period_end) {
        status = <Pill tone="attention" soft>Ends {end}</Pill>
        line = `Cancelled. You keep ${name} until ${end}, then you move to Free. You will not be charged again.`
    } else if (sub.recurring) {
        status = <Pill tone="success" soft>Active</Pill>
        // the real amount of this subscription; no price at all when it is not known
        line = sub.price
            ? `You pay ${money(sub.price.amount, sub.price.currency)} a ${perOf(sub.price.period)}. Renews automatically on ${end}.`
            : `Renews automatically on ${end}${sub.billing_period ? ` (${sub.billing_period})` : ''}.`
        if (sub.pending_plan) line += ` Switching to ${cap(sub.pending_plan)} at that renewal.`
    } else {
        status = <Pill tone="history" soft>Fixed term</Pill>
        line = `${name} runs until ${end} and will not renew. After that you can subscribe again.`
    }
    return (
        <section className="pt-current" aria-label="Your plan">
            <div className="pt-current-main">
                <div className="pt-current-title">
                    <h2 className="pt-current-name">{name} plan</h2>
                    {status}
                </div>
                <p className="pt-current-line">{line}</p>
            </div>
            {sub.can_cancel && (
                <button type="button" className="pt-link" onClick={onManage}>{stopped ? 'Cancel subscription' : 'Manage plan / Cancel'}</button>
            )}
        </section>
    )
}

// ── Auto Apply: its own item, paid per application ──────────────────
function AutoApplySection() {
    const q = useQuery({
        queryKey: ['autoapply-public'],
        queryFn: () => apiFetch('/api/autoapply/public', { timeout: 8000 }),
        staleTime: 5 * 60_000,
        retry: 1,
    })
    const open = q.data?.requires_plan === false
    const needs = q.data?.requires_plan === true
    return (
        <section className="pt-aa" aria-labelledby="pt-aa-h">
            <div className="pt-plan-head">
                <h2 id="pt-aa-h" className="pt-name">Auto Apply</h2>
                <p className="pt-aa-price">{rupees(applicationPricePaise())} per application</p>
            </div>
            <p className="pt-tagline">
                {open && q.data.all_roles ? 'For every role. ' : ''}{open ? 'With or without a plan. ' : ''}{needs ? 'Needs Pro or Max. ' : ''}You pay only when we submit.
            </p>
            <Button variant="primary" size="lg" block to="/autoapply" className="pt-btn"
                onClick={() => trackUi(TRACK.CTA_CLICK, { id: 'pricing_autoapply', section: 'autoapply' })}>Find my jobs</Button>
        </section>
    )
}

export default function PricingPage() {
    const { plan: currentPlan, subscription: sub, refetch, isLoading: entLoading } = useEntitlements()
    const stopped = isStopped(sub)
    const toast = useToast()
    const { currency, ready: currencyReady } = useGeoCurrency()
    const { user } = useAuth()
    const navigate = useNavigate()
    const [billing, setBilling] = useState('monthly') // 'monthly' | 'yearly'
    const [note, setNote] = useState('')
    const [pending, setPending] = useState('')
    const [sheet, setSheet] = useState(null) // null | 'coupon' | 'manage' | { switchTo: 'pro'|'max' }
    const [busy, setBusy] = useState(false)
    const [manageMsg, setManageMsg] = useState(null)

    // Billing availability (kill switch + this user's currency plan ids).
    const statusQ = useQuery({
        queryKey: ['subscriptions-status', user?.id ?? null],
        queryFn: () => apiFetch('/api/subscriptions/status'),
        enabled: !!user,
        staleTime: 60_000,
        retry: 1,
    })
    const status = user ? statusQ.data : null
    // Prices wait for the currency; the signed-in state also waits for its plan.
    const ready = currencyReady && (!user || !entLoading)

    useEffect(() => { track(EVENTS.PRICING_VIEWED) }, [])

    // "2 months free" only when it is true for both plans in this currency
    const freeMonths = useMemo(() => Math.min(...['pro', 'max'].map((p) => {
        const m = priceOf(p, 'monthly', currency)
        const y = priceOf(p, 'yearly', currency)
        return m && y ? Math.floor(12 - y / m + 0.05) : 0
    })), [currency])

    async function subscribe(plan) {
        if (!user) { navigate(authPathFor(window.location)); return }
        setNote('')
        setPending(plan)
        track(EVENTS.CHECKOUT_STARTED, { plan, billing })
        try {
            const r = await startRazorpayCheckoutFlow({ plan, billingPeriod: billing, user, shown: { amount: priceOf(plan, billing, currency), currency } })
            track(EVENTS.CHECKOUT_COMPLETED, { plan, billing })
            refetch()
            navigate(r && r.processing ? '/subscription/success?pending=1' : '/subscription/success')
        } catch (err) {
            if (err?.code === 'dismissed') {
                // user closed the modal, nothing to say
            } else if (err?.code === 'unconfigured') {
                setNote('Subscriptions are not available yet. Please check back soon.')
            } else if (err?.code === 'already') {
                setNote(err.message)
                refetch()
            } else {
                setNote(err?.message || 'Could not complete the payment.')
            }
        } finally {
            setPending('')
        }
    }

    async function cancelPlan() {
        setBusy(true)
        setManageMsg(null)
        try {
            await apiFetch('/api/subscriptions/cancel', { method: 'POST', json: {} })
            await refetch()
            setSheet(null)
            // a stopped subscription leaves no panel behind that could say it
            if (stopped) toast.success('Cancelled. You will not be charged again.')
        } catch (err) {
            setManageMsg({ ok: false, text: err?.body?.message || 'Could not cancel right now. Please try again.' })
        } finally {
            setBusy(false)
        }
    }

    async function switchPlan(plan) {
        setBusy(true)
        setManageMsg(null)
        try {
            await apiFetch('/api/subscriptions/change', { method: 'POST', json: { plan, ...(switchPrice ? { shown: switchPrice } : {}) } })
            await refetch()
            setSheet(null)
        } catch (err) {
            setManageMsg({ ok: false, text: err?.body?.message || 'Could not switch plans right now.' })
        } finally {
            setBusy(false)
        }
    }

    const [couponCode, setCouponCode] = useState('')
    const [couponBusy, setCouponBusy] = useState(false)
    const [couponMsg, setCouponMsg] = useState(null)

    async function redeemPlanCoupon() {
        if (!user) { setCouponMsg({ ok: false, text: 'Please sign in first.' }); return }
        const code = couponCode.trim().toUpperCase()
        if (!code) return
        setCouponBusy(true)
        setCouponMsg(null)
        try {
            const r = await apiFetch('/api/payments/coupon', { json: { code, billingPeriod: billing } })
            refetch()
            const credit = r.credited_paise ? ` ₹${Math.round(r.credited_paise / 100).toLocaleString('en-IN')} added to your Auto Apply wallet.` : ''
            setCouponMsg({ ok: true, text: `${r.plan === 'max' ? 'Max' : 'Pro'} plan is active until ${fmtDate(r.current_period_end)}.${credit}` })
        } catch (err) {
            setCouponMsg({ ok: false, text: err?.body?.message || err?.message || 'Could not apply the coupon.' })
        } finally {
            setCouponBusy(false)
        }
    }

    const closeSheet = () => { setSheet(null); setManageMsg(null) }
    const switchTo = sheet && typeof sheet === 'object' ? sheet.switchTo : null
    // price of the plan you switch to, on your own billing period and currency (unknown -> not shown)
    const switchPrice = switchTo && sub?.price
        ? { amount: priceOf(switchTo, sub.price.period, sub.price.currency), currency: sub.price.currency } : null
    // an older, lower price is lost by leaving the plan: say so before the user confirms
    const listPrice = sub?.price ? priceOf(sub.paid_plan || sub.plan, sub.price.period, sub.price.currency) : null
    const losesPrice = !!listPrice && sub.price.amount < listPrice
    const losesNote = losesPrice
        ? `Your price is ${money(sub.price.amount, sub.price.currency)} a ${perOf(sub.price.period)}. If you come back to ${cap(sub.paid_plan || sub.plan)} later, it is ${money(listPrice, sub.price.currency)}.` : ''
    const endDate = fmtDate(sub?.current_period_end)
    const renewal = billing === 'yearly'
        ? 'Billed yearly, cancel anytime. Renews automatically every year.'
        : 'Billed monthly, cancel anytime. Renews automatically every month.'

    return (
        <>
            <Navbar />
            {pending && (
                <div className="pricing-overlay" aria-live="polite">
                    <div>
                        <span className="spinner-lg" />
                        <span>Opening secure checkout…</span>
                    </div>
                </div>
            )}
            <PageContainer width="lg" className="pt-wrap">
                <PageHeader section="me" title="Pricing" subtitle={null} />

                {user && sub && <CurrentPlanPanel sub={sub} onManage={() => setSheet('manage')} />}

                {AUTOAPPLY_ENABLED && <AutoApplySection />}

                <div className="pt-controls">
                    <h2 className="pt-h2">Interview prep for software roles</h2>
                    <Segmented label="Billing period" value={billing} onChange={setBilling} block
                        options={[{ value: 'monthly', label: 'Monthly' }, { value: 'yearly', label: freeMonths > 0 ? `Yearly, ${freeMonths} month${freeMonths === 1 ? '' : 's'} free` : 'Yearly' }]} />
                </div>
                {note && <ErrorState compact title="Checkout" message={note} />}

                <div className="pt-grid">
                    {SHOWN_PLANS.map((id) => (
                        <PlanSection
                            key={id}
                            id={id}
                            billing={billing}
                            currency={currency}
                            ready={ready}
                            isCurrent={ready && currentPlan === id}
                            status={status}
                            sub={sub}
                            pending={pending}
                            onSubscribe={(p) => { trackUi(TRACK.CTA_CLICK, { id: `pricing_${p}`, section: 'me' }); subscribe(p) }}
                            onSwitch={(p) => setSheet({ switchTo: p })}
                        />
                    ))}
                </div>

                <p className="pt-renewal">{renewal}</p>

                <div className="pt-links">
                    <button type="button" className="pt-link" onClick={() => setSheet('coupon')}>Have a coupon code?</button>
                </div>

                <section className="pt-faq prose" aria-labelledby="pt-faq-h">
                    <h2 id="pt-faq-h" className="pt-h2">Questions</h2>
                    {[...FAQ, PAYMENT_FAQ[currency] || PAYMENT_FAQ.INR].map(([q, a]) => (
                        <details key={q}>
                            <summary>{q}</summary>
                            <p>{a}</p>
                        </details>
                    ))}
                </section>

                <p className="pt-fine">
                    {ready ? `Prices in ${currency}. ` : ''}Secure checkout by Razorpay. Cancel before the renewal date to avoid the next charge.
                </p>
            </PageContainer>

            {/* Manage / cancel: the confirm shows the end date */}
            <Sheet
                open={sheet === 'manage'}
                onClose={closeSheet}
                title={stopped ? 'Cancel subscription' : 'Manage plan'}
                description={sub ? `${cap(stopped ? sub.paid_plan || 'old' : sub.plan)} plan, ${sub.billing_period || 'recurring'}` : undefined}
            >
                <div className="pt-manage">
                    {stopped ? (
                        <p>You are on Free already, so you lose nothing. After you cancel, no more payments are tried. You can subscribe again anytime. {losesNote}</p>
                    ) : <p>
                        If you cancel, you keep <strong>{cap(sub?.plan)}</strong> until <strong>{endDate}</strong>. After that you move to Free and
                        are not charged again. You can subscribe again anytime. {losesNote}
                    </p>}
                    {manageMsg && <p role="alert" className="pt-msg is-err">{manageMsg.text}</p>}
                    <Button variant="danger" size="lg" block onClick={cancelPlan} busy={busy} busyLabel="Cancelling">
                        {stopped ? 'Cancel subscription' : `Cancel at end of period (${endDate})`}
                    </Button>
                    <Button variant="secondary" size="lg" block onClick={closeSheet} disabled={busy}>{stopped ? 'Not now' : 'Keep my plan'}</Button>
                </div>
            </Sheet>

            {/* Pro <-> Max */}
            <Sheet open={!!switchTo} onClose={closeSheet} title={switchTo ? `Switch to ${cap(switchTo)}` : 'Switch plan'}>
                <div className="pt-manage">
                    <p>
                        Your plan changes to <strong>{cap(switchTo)}</strong> at your next renewal on <strong>{endDate}</strong>, on the same billing period.
                        Until then you keep {cap(sub?.plan)}.{switchPrice ? ` The new price is ${money(switchPrice.amount, switchPrice.currency)} a ${perOf(sub.price.period)}.` : ''} {losesNote}
                    </p>
                    {manageMsg && <p role="alert" className="pt-msg is-err">{manageMsg.text}</p>}
                    <Button variant="primary" size="lg" block onClick={() => switchPlan(switchTo)} busy={busy} busyLabel="Scheduling">
                        Switch at renewal
                    </Button>
                    <Button variant="secondary" size="lg" block onClick={closeSheet} disabled={busy}>Not now</Button>
                </div>
            </Sheet>

            <Sheet open={sheet === 'coupon'} onClose={closeSheet} title="Have a code?" description="Enter your coupon to unlock a plan.">
                <form onSubmit={(e) => { e.preventDefault(); redeemPlanCoupon() }} className="pt-coupon">
                    <label htmlFor="plan-coupon" className="sys-field-label">Coupon code</label>
                    <input id="plan-coupon" className="input-field" placeholder="e.g. WELCOME" maxLength={40} value={couponCode}
                        autoComplete="off" autoCapitalize="characters"
                        onChange={(e) => { setCouponCode(e.target.value); setCouponMsg(null) }}
                        disabled={couponBusy} />
                    <Button type="submit" variant="primary" size="lg" block disabled={!couponCode.trim()} busy={couponBusy} busyLabel="Applying…">Apply code</Button>
                    {couponMsg && (
                        <p role="status" className={`pt-msg ${couponMsg.ok ? 'is-ok' : 'is-err'}`}>{couponMsg.text}</p>
                    )}
                </form>
            </Sheet>
        </>
    )
}
