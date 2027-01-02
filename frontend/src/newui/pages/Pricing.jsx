// Plans and what an application costs: one table, read across. Prices and limits come from config/tiers.js, the checkout from lib/razorpay.js.
// No price is shown until the currency is known, so rupees never flash before dollars.
import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { TIERS, applicationPricePaise, priceInrPaise, priceUsdCents } from '../../../config/tiers.js'
import { useAuth } from '../../contexts/AuthContext'
import { track, EVENTS } from '../../lib/analytics'
import { apiFetch } from '../../lib/apiClient'
import { isStopped } from '../../lib/billing'
import { startCheckout as startRazorpayCheckoutFlow } from '../../lib/razorpay'
import { authPathFor } from '../../lib/returnTo'
import { AUTOAPPLY_ENABLED } from '../../lib/sections'
import { track as trackUi, TRACK } from '../../lib/track'
import { useEntitlements } from '../../lib/useEntitlements'
import { useGeoCurrency } from '../../lib/useGeoCurrency'
import { Page, Seg, Sheet, Sk, toast } from '../kit'
import './Pricing.css'

const NAME = { free: 'Free', pro: 'Pro', max: 'Max' }
const SHOWN = ['free', 'pro', 'max']

const rupees = (paise) => `₹${Math.round((paise || 0) / 100).toLocaleString('en-IN')}`

const FAQ = [
    ['Does my plan renew automatically?', 'Yes. Pro and Max renew every month or year until you cancel. You can cancel anytime from this page and keep access until the end of the period you paid for.'],
    ['What if a payment fails?', 'You keep access for 3 days while we retry. If it still fails, you return to Free. Nothing else is charged.'],
    ['Can I switch between Pro and Max?', 'Yes. The switch takes effect at your next renewal, on the same billing period.'],
    ['Does Auto Apply come with a plan?', `No. Auto Apply is separate: ${rupees(applicationPricePaise())} per application, from your wallet. You pay only when we submit.`, ' You need Pro or Max to start it.'],
    ['Is there a free plan?', 'Yes, and it does not end. Resume optimizations need Pro or Max.'],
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

const num = (v) => v.toLocaleString('en-IN')
/** The lines of the table, only what the code really gives: [label, detail, (plan id) -> words]. needsPlan is undefined until the server said it: then no line about it. */
function lines(needsPlan) {
    const checks = (id) => { const v = TIERS[id].limits.resume_optimizer_per_month; return isInf(v) ? 'Unlimited' : v ? `${num(v)} a month` : 'Not included' }
    return [
        ['Job search', null, () => 'Included'],
        ['Job market numbers', null, () => 'Included'],
        ['Resume optimizations', null, checks],
        ...(AUTOAPPLY_ENABLED && needsPlan !== undefined ? [['Auto Apply', 'from your wallet', (id) => (needsPlan && id === 'free' ? 'Not included' : `${rupees(applicationPricePaise())} per application`)]] : []),
    ]
}

/** What the button of a paid plan says and does. */
function PlanButton({ id, ready, isCurrent, status, sub, pending, onSubscribe, onSwitch }) {
    const canSwitch = !isCurrent && !!sub?.recurring && !sub.cancel_at_period_end && !sub.pending_plan && sub.plan !== 'free'
    const off = (t) => <button type="button" className="nui-btn is-line" disabled>{t}</button>
    if (isCurrent) return off('Current plan')
    if (status && !status.configured) return off('Coming soon')
    if (canSwitch) return <button type="button" className="nui-btn is-line" onClick={() => onSwitch(id)}>Switch to {NAME[id]}</button>
    // Legacy term, coupon or already cancelling: subscribe once it ends.
    if (sub && sub.plan !== 'free') return off('After your current plan ends')
    return <button type="button" className={`nui-btn ${id === 'pro' ? '' : 'is-line'}`} onClick={() => onSubscribe(id)} disabled={!ready || !!pending} aria-busy={pending === id}>{pending === id ? 'Opening checkout' : `Get ${NAME[id]}`}</button>
}

// ── your plan: renewal date, status, manage / cancel ──
function CurrentPlanPanel({ sub, onManage }) {
    const stopped = isStopped(sub)
    const name = cap(stopped ? sub.paid_plan || 'old' : sub.plan)
    const end = fmtDate(sub.current_period_end)
    let status
    let line
    if (stopped) {
        status = <b className="is-warn">Payment failed</b>
        line = 'Your payment did not go through, so you are on Free now. The payment company may still try to charge you. Cancel to stop that.'
    } else if (sub.status === 'past_due') {
        status = <b className="is-warn">Payment failed</b>
        line = `Your last payment did not go through. Access continues until ${fmtDate(sub.grace_until) || end}, then you move to Free unless a retry succeeds.`
    } else if (sub.cancel_at_period_end) {
        status = <b className="is-warn">Ends {end}</b>
        line = `Cancelled. You keep ${name} until ${end}, then you move to Free. You will not be charged again.`
    } else if (sub.recurring) {
        status = <b className="is-good">Active</b>
        // the real amount of this subscription; no price at all when it is not known
        line = sub.price
            ? `You pay ${money(sub.price.amount, sub.price.currency)} a ${perOf(sub.price.period)}. Renews automatically on ${end}.`
            : `Renews automatically on ${end}${sub.billing_period ? ` (${sub.billing_period})` : ''}.`
        if (sub.pending_plan) line += ` Switching to ${cap(sub.pending_plan)} at that renewal.`
    } else {
        status = <b>Fixed term</b>
        line = `${name} runs until ${end} and will not renew. After that you can subscribe again.`
    }
    return (
        <section className="pr-now" aria-label="Your plan">
            <div><h2>{name} plan {status}</h2><p>{line}</p></div>
            {sub.can_cancel && <button type="button" className="nui-btn is-line" onClick={onManage}>{stopped ? 'Cancel subscription' : 'Manage plan / Cancel'}</button>}
        </section>
    )
}

export default function Pricing() {
    const { plan: currentPlan, subscription: sub, refetch, isLoading: entLoading } = useEntitlements()
    const stopped = isStopped(sub)
    const { currency, ready: currencyReady } = useGeoCurrency()
    const { user } = useAuth()
    const navigate = useNavigate()
    const [billing, setBilling] = useState('monthly') // 'monthly' | 'yearly'
    const [note, setNote] = useState('')
    const [pending, setPending] = useState('')
    const [sheet, setSheet] = useState(null) // null | 'coupon' | 'manage' | { switchTo: 'pro'|'max' }
    const [busy, setBusy] = useState(false)
    const [manageMsg, setManageMsg] = useState(null)

    const publicQ = useQuery({
        queryKey: ['autoapply-public'],
        queryFn: () => apiFetch('/api/autoapply/public', { timeout: 8000 }),
        enabled: AUTOAPPLY_ENABLED,
        staleTime: 5 * 60_000,
        retry: 1,
    })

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
            if (stopped) toast('Cancelled. You will not be charged again.')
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

    const rows = lines(publicQ.data?.requires_plan)
    const plans = SHOWN.map((id) => {
        const isCurrent = ready && currentPlan === id
        // On your own plan: the price you really pay (it can be an older one), or no price when we do not know it.
        const price = isCurrent && id !== 'free' ? sub?.price || null : { amount: id === 'free' ? 0 : priceOf(id, billing, currency), currency, period: billing }
        return { id, isCurrent, price }
    })
    const needs = publicQ.data?.requires_plan
    const open = needs === false

    return (
        <Page name="pricing" title="Pricing">
            {pending && <div className="pr-wait" role="status"><span>Opening secure checkout…</span></div>}
            <div className="pr">
                <header className="pr-head">
                    <h1>Pricing</h1>
                    <Seg label="Billing period" value={billing} onChange={setBilling} options={[['monthly', 'Monthly'], ['yearly', freeMonths > 0 ? `Yearly, ${freeMonths} month${freeMonths === 1 ? '' : 's'} free` : 'Yearly']]} />
                </header>

                {user && sub && <CurrentPlanPanel sub={sub} onManage={() => setSheet('manage')} />}
                {note && <p role="alert" className="pr-note">{note}</p>}

                <table className="pr-table">
                    <thead>
                        <tr>
                            <td />
                            {plans.map(({ id, price }) => (
                                <th key={id} scope="col">
                                    <span>{NAME[id]}</span>
                                    {!ready ? <Sk w={64} h={22} /> : price && <b className="num">{id === 'free' ? (currency === 'USD' ? '$0' : '₹0') : money(price.amount, price.currency)}</b>}
                                    {ready && price && <small>{id === 'free' ? 'for good' : `a ${perOf(price.period)}`}</small>}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map(([label, detail, of]) => (
                            <tr key={label}>
                                <th scope="row">{label}{detail && <small>{detail}</small>}</th>
                                {plans.map(({ id }) => { const t = of(id); return <td key={id} className={t === 'Not included' ? 'is-no' : ''}>{t}</td> })}
                            </tr>
                        ))}
                    </tbody>
                    <tfoot>
                        <tr>
                            <td />
                            {plans.map(({ id, isCurrent }) => (
                                <td key={id}>{id !== 'free' && (
                                    <PlanButton id={id} ready={ready} isCurrent={isCurrent} status={status} sub={sub} pending={pending}
                                        onSubscribe={(p) => { trackUi(TRACK.CTA_CLICK, { id: `pricing_${p}`, section: 'me' }); subscribe(p) }} onSwitch={(p) => setSheet({ switchTo: p })} />
                                )}</td>
                            ))}
                        </tr>
                    </tfoot>
                </table>
                <p className="pr-fine">{renewal} {ready ? `Prices in ${currency}. ` : ''}Secure checkout by Razorpay. Cancel before the renewal date to avoid the next charge. <button type="button" onClick={() => setSheet('coupon')}>Have a coupon code?</button></p>

                {AUTOAPPLY_ENABLED && (
                    <section className="pr-auto" aria-labelledby="pr-auto-h">
                        <h2 id="pr-auto-h">Auto Apply</h2>
                        <p><b className="num">{rupees(applicationPricePaise())}</b> per application</p>
                        <p>{open && publicQ.data.all_roles ? 'For every role. ' : ''}{open ? 'With or without a plan. ' : ''}{needs ? 'Needs Pro or Max. ' : ''}You pay only when we submit.</p>
                        <Link className="nui-btn is-line" to="/autoapply" onClick={() => trackUi(TRACK.CTA_CLICK, { id: 'pricing_autoapply', section: 'autoapply' })}>Find my jobs</Link>
                    </section>
                )}

                <section className="pr-faq" aria-labelledby="pr-faq-h">
                    <h2 id="pr-faq-h">Questions</h2>
                    {[...FAQ, PAYMENT_FAQ[currency] || PAYMENT_FAQ.INR].map(([q, a, withPlan]) => (
                        <details key={q}><summary>{q}</summary><p>{a}{needs ? withPlan : null}</p></details>
                    ))}
                </section>
            </div>

            {/* Manage / cancel: the confirm shows the end date */}
            {sheet === 'manage' && sub && (
                <Sheet title={stopped ? 'Cancel subscription' : 'Manage plan'} onClose={closeSheet} className="pr-sheet" footer={<>
                    <button type="button" className="nui-btn is-line is-bad" onClick={cancelPlan} disabled={busy}>{busy ? 'Cancelling' : stopped ? 'Cancel subscription' : 'Cancel at end of period'}</button>
                    <button type="button" className="nui-btn is-line" onClick={closeSheet} disabled={busy}>{stopped ? 'Not now' : 'Keep my plan'}</button>
                </>}>
                    <p className="pr-sub">{cap(stopped ? sub.paid_plan || 'old' : sub.plan)} plan, {sub.billing_period || 'recurring'}</p>
                    {stopped ? (
                        <p>You are on Free already, so you lose nothing. After you cancel, no more payments are tried. You can subscribe again anytime. {losesNote}</p>
                    ) : <p>
                        If you cancel, you keep <strong>{cap(sub?.plan)}</strong> until <strong>{endDate}</strong>. After that you move to Free and
                        are not charged again. You can subscribe again anytime. {losesNote}
                    </p>}
                    {manageMsg && <p role="alert" className="is-bad">{manageMsg.text}</p>}
                </Sheet>
            )}

            {/* Pro <-> Max */}
            {switchTo && (
                <Sheet title={`Switch to ${cap(switchTo)}`} onClose={closeSheet} className="pr-sheet" footer={<>
                    <button type="button" className="nui-btn" onClick={() => switchPlan(switchTo)} disabled={busy}>{busy ? 'Scheduling' : 'Switch at renewal'}</button>
                    <button type="button" className="nui-btn is-line" onClick={closeSheet} disabled={busy}>Not now</button>
                </>}>
                    <p>
                        Your plan changes to <strong>{cap(switchTo)}</strong> at your next renewal on <strong>{endDate}</strong>, on the same billing period.
                        Until then you keep {cap(sub?.plan)}.{switchPrice ? ` The new price is ${money(switchPrice.amount, switchPrice.currency)} a ${perOf(sub.price.period)}.` : ''} {losesNote}
                    </p>
                    {manageMsg && <p role="alert" className="is-bad">{manageMsg.text}</p>}
                </Sheet>
            )}

            {sheet === 'coupon' && (
                <Sheet title="Have a code?" onClose={closeSheet} className="pr-sheet">
                    <form onSubmit={(e) => { e.preventDefault(); redeemPlanCoupon() }}>
                        <label htmlFor="plan-coupon">Coupon code</label>
                        <div>
                            <input id="plan-coupon" placeholder="e.g. WELCOME" maxLength={40} value={couponCode} autoComplete="off" autoCapitalize="characters"
                                onChange={(e) => { setCouponCode(e.target.value); setCouponMsg(null) }} disabled={couponBusy} />
                            <button type="submit" className="nui-btn" disabled={!couponCode.trim() || couponBusy}>{couponBusy ? 'Applying' : 'Apply code'}</button>
                        </div>
                        {couponMsg && <p role="status" className={couponMsg.ok ? 'is-good' : 'is-bad'}>{couponMsg.text}</p>}
                    </form>
                </Sheet>
            )}
        </Page>
    )
}
