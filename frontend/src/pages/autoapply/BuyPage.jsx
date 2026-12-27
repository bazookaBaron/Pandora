import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../lib/apiClient'
import { ErrorState, errorText } from '../../components/shared/states'
import { HelpChip, PageHeader, Row, Sheet, StatusBanner } from '../../components/ui'
import { track, TRACK } from '../../lib/track'
import { useAutoApplyMe, useStartBatch, useSupply, useWallet } from '../../lib/useAutoApply'
import { AUTO_APPLY, TIERS } from '../../../config/tiers.js'
import { AALayout, PRICE_LINE, fmtDate, matchShown, rupees, setupLinkFor } from './ui'
import AmountSlider from '../../components/shared/AmountSlider'
import WalletTopUp from './WalletTopUp'
import './buy.css'
import './wallet.css'

function useDebounced(value, ms) {
    const [v, setV] = useState(value)
    useEffect(() => {
        const t = setTimeout(() => setV(value), ms)
        return () => clearTimeout(t)
    }, [value, ms])
    return v
}

const proMonthly = TIERS?.pro?.price_inr?.monthly

/** "Includes jobs from across India (the user's apply country), last 90 days." from GET /supply's widened_parts (the broadening ladder). */
function widenedLine(d) {
    const parts = (d && d.widened_parts) || []
    if (!parts.length) return ''
    const india = parts.includes('locations')
    const days = parts.includes('window') ? d.widened_window_days : null
    const where = { US: 'the US', EU: 'Europe' }[d.apply_country] || 'India'
    if (india) return `Includes jobs from across ${where}${days ? `, last ${days} days` : ''}.`
    return `Includes jobs${days ? ` from the last ${days} days` : ''}.`
}

function MatchesSheet({ open, onClose, supply, size, loading, failed }) {
    const d = supply
    return (
        <Sheet open={open} onClose={onClose} title="Matching jobs" description={d ? `${matchShown(d.count, AUTO_APPLY.wallet.max_size)} jobs fit your setup right now.` : undefined}>
            {d && Array.isArray(d.sample) && d.sample.length > 0 ? (
                <ul className="sys-rows buy-matches">
                    {d.sample.map((j, i) => (
                        <li key={`${j.company}-${j.title}-${i}`}><Row title={`${j.company} · ${j.title}`} meta={fmtDate(j.posted_at, false)} /></li>
                    ))}
                </ul>
            ) : <p className="aa-muted">{loading ? 'Finding matching jobs…' : failed ? 'Could not load matching jobs. Try again in a moment.' : 'No matching jobs yet.'}</p>}
            {widenedLine(d) && <p className="aa-muted" style={{ marginTop: 12 }}>{widenedLine(d)}</p>}
            <p className="aa-muted" style={{ marginTop: 8 }}>We keep applying to matching jobs until all your applications are sent or no new matches turn up.</p>
        </Sheet>
    )
}

/** Start a batch from the wallet: 1 to 100 applications, matching your profile. No up-front charge. */
export default function BuyPage() {
    const me = useAutoApplyMe()
    const wallet = useWallet()
    const navigate = useNavigate()
    const [params] = useSearchParams()
    const start = useStartBatch()
    const [topup, setTopup] = useState(false)
    const [sheet, setSheet] = useState(null) // 'matches'

    const config = me.data?.config || {}
    const minSize = config.wallet?.min_size || AUTO_APPLY.wallet.min_size
    const maxSize = config.wallet?.max_size || AUTO_APPLY.wallet.max_size
    // "Start again with remaining" pre-fills size and window (?size=&days=)
    const qSize = Number(params.get('size'))
    const qDays = Number(params.get('days'))
    const [size, setSize] = useState(Number.isInteger(qSize) && qSize >= 1 && qSize <= AUTO_APPLY.wallet.max_size ? qSize : 25)
    const [windowDays, setWindowDays] = useState(Number.isInteger(qDays) && qDays >= 1 && qDays <= 30 ? qDays : null)
    const [note, setNote] = useState(null)
    const qc = useQueryClient()
    const [codeOpen, setCodeOpen] = useState(false)
    const [code, setCode] = useState('')
    const [codeBusy, setCodeBusy] = useState(false)
    const [codeMsg, setCodeMsg] = useState(null)

    async function redeemCode() {
        const c = code.trim().toUpperCase()
        if (!c) return
        setCodeBusy(true)
        setCodeMsg(null)
        try {
            const r = await apiFetch('/api/payments/coupon', { json: { code: c } })
            qc.invalidateQueries()
            setCodeMsg({ ok: true, text: r.credited_paise ? `₹${Math.round(r.credited_paise / 100).toLocaleString('en-IN')} added to your wallet.` : 'Code applied.' })
            setCode('')
        } catch (err) {
            setCodeMsg({ ok: false, text: err?.body?.message || err?.message || 'Could not apply the code.' })
        } finally {
            setCodeBusy(false)
        }
    }

    useEffect(() => {
        if (windowDays === null && me.data) setWindowDays(config.window_days_default ?? 30)
    }, [me.data, windowDays, config.window_days_default])
    const wd = windowDays ?? 30
    const debouncedWd = useDebounced(wd, 350)

    const supplyWd = me.data && windowDays !== null && debouncedWd === wd ? debouncedWd : 0
    const supplyService = useSupply('service', supplyWd, maxSize) // one count for every slider position
    const supplyProduct = useSupply('product', supplyWd, maxSize)
    const supplyLoading = supplyService.isLoading || supplyProduct.isLoading
    const supplyData = supplyService.data || supplyProduct.data
        ? {
            count: (supplyService.data?.count || 0) + (supplyProduct.data?.count || 0),
            sample: [...(supplyProduct.data?.sample || []), ...(supplyService.data?.sample || [])].slice(0, 50),
            widened_parts: supplyProduct.data?.widened_parts || supplyService.data?.widened_parts,
            widened_window_days: supplyService.data?.widened_window_days,
        }
        : null

    const viewed = useRef(false)
    useEffect(() => {
        if (viewed.current || !me.data) return
        viewed.current = true
        track(TRACK.BUY_VIEW, { pack: 'wallet', size })
    }, [me.data, size])

    const eligible = !!me.data?.eligible
    const onboarded = !!me.data?.onboarding_done
    const check = me.data?.profile_check
    const profileMissing = check && !check.ok ? check.missing || [] : []
    const minStart = wallet.data?.min_start_paise ?? config.wallet?.rate_paise?.product ?? AUTO_APPLY.wallet.rate_paise.product
    const balance = wallet.data?.balance_paise
    const shortfall = balance == null ? 0 : Math.max(0, minStart - balance)
    const needsFunds = balance != null && shortfall > 0
    const needsPlan = !!me.data && !eligible
    const busy = start.isPending

    async function begin() {
        setNote(null)
        track(TRACK.PAY_START, { pack: 'wallet', size })
        try {
            const out = await start.mutateAsync({ size, window_days: wd })
            track(TRACK.PAY_SUCCESS, { pack: 'wallet', size, amount: 0 })
            navigate(out?.batch?.id ? `/autoapply/batches/${out.batch.id}?new=1` : '/autoapply')
        } catch (err) {
            if (err?.code === 'insufficient_balance') { wallet.refetch(); setTopup(true) }
            else if (err?.status === 403 || err?.code === 'not_eligible') setNote({ kind: 'eligible', text: err.message })
            else if (err?.code === 'consent_required') setNote({ kind: 'consent', text: errorText(err) })
            else if (err?.status === 409 || err?.code === 'monthly_cap') setNote({ kind: 'cap', text: err.message })
            else setNote({ kind: 'error', text: errorText(err) })
        }
    }

    let banner = null
    if (me.data && !onboarded) {
        banner = <StatusBanner tone="warn" text="Finish setup before you start" action={{ label: 'Finish setup', to: '/autoapply/account' }} />
    } else if (me.data && profileMissing.length > 0) {
        banner = <StatusBanner tone="warn" text={`${profileMissing.length} profile item${profileMissing.length === 1 ? '' : 's'} left. We start when that is done.`} action={{ label: 'Fix', to: setupLinkFor(profileMissing) }} />
    }

    return (
        <AALayout>
            <PageHeader section="autoapply" title="Start applying" subtitle="We apply to jobs that match your profile." back={{ to: '/autoapply', label: 'Auto Apply' }}
                aside={<HelpChip term="pack" />} />

            {banner && <div className="aa-gap">{banner}</div>}

            <AmountSlider value={size} onChange={setSize} min={minSize} max={maxSize} disabled={busy} label="How many applications" />

            <p className="wl-note" style={{ margin: '10px 0 12px' }}>
                {PRICE_LINE(config)}.{' '}
                <span className={supplyData && supplyData.count < size ? 'buy-card-low' : 'buy-card-match'}>
                    {supplyLoading && !supplyData ? 'Counting matching jobs…' : supplyData ? `${matchShown(supplyData.count, maxSize)} matching jobs` : ''}
                </span>
            </p>

            {needsPlan && (
                <p className="buy-plan" role="note">
                    Needs a Pro or Max plan{proMonthly ? ` (from ${rupees(proMonthly)}/mo)` : ''}. <Link to="/pricing">See plans</Link>
                </p>
            )}

            <ul className="sys-rows buy-rows">
                <li><Row leading={<Search size={18} />} title="See matching jobs" onClick={() => setSheet('matches')} /></li>
            </ul>

            {note?.kind === 'eligible' && (
                <StatusBanner tone="warn" className="aa-gap" text={note.text && note.text !== 'not_eligible' ? note.text : 'Auto Apply needs an active Pro or Max plan.'} action={{ label: 'See plans', to: '/pricing' }} />
            )}
            {note?.kind === 'cap' && <StatusBanner tone="warn" className="aa-gap" text={note.text} />}
            {note?.kind === 'consent' && (
                <StatusBanner tone="warn" className="aa-gap" text={note.text} action={{ label: 'Open setup', to: '/autoapply/account?step=review' }} />
            )}
            {note?.kind === 'error' && <ErrorState compact message={note.text} style={{ marginBottom: 12 }} />}

            <div className="buy-bar" aria-label="Start">
                <div className="buy-bar-total">
                    <strong>{balance == null ? '—' : rupees(balance)}</strong>
                    <span>{needsFunds ? 'Wallet empty. Add money to start.' : 'in your wallet · used only for applications we submit'}</span>
                </div>
                {needsPlan ? (
                    <Link to="/pricing" className="sys-tone-btn buy-bar-btn" onClick={() => track(TRACK.CTA_CLICK, { id: 'buy_needs_plan', section: 'autoapply' })}>Get Pro</Link>
                ) : needsFunds ? (
                    <button type="button" className="sys-tone-btn buy-bar-btn" onClick={() => setTopup(true)}>Add money</button>
                ) : (
                    <button type="button" className="sys-tone-btn buy-bar-btn" onClick={begin} disabled={busy || !onboarded || balance == null} aria-busy={busy || undefined}>
                        {busy ? 'Starting…' : `Start ${size} application${size === 1 ? '' : 's'}`}
                    </button>
                )}
            </div>
            {!needsPlan && !needsFunds && (
                <p className="wl-note" style={{ marginTop: 8 }}>
                    <button type="button" className="buy-code-link" onClick={() => setTopup(true)}>Add money</button>
                </p>
            )}
            <p className="wl-note" style={{ marginTop: 8 }}>
                <button type="button" className="buy-code-link" onClick={() => { setCodeOpen(true); setCodeMsg(null) }}>Have a coupon code?</button>
            </p>
            <Sheet open={codeOpen} onClose={() => setCodeOpen(false)} title="Have a coupon code?" description="Codes add wallet credit and, if you have no plan, unlock one.">
                <form onSubmit={(e) => { e.preventDefault(); redeemCode() }} className="aa-stack" style={{ gap: 12 }}>
                    <label htmlFor="buy-coupon" className="field-label">Coupon code</label>
                    <input id="buy-coupon" className="input-field" maxLength={40} value={code} autoComplete="off" autoCapitalize="characters"
                        onChange={(e) => { setCode(e.target.value); setCodeMsg(null) }} disabled={codeBusy} />
                    <button type="submit" className="sys-tone-btn" disabled={!code.trim() || codeBusy}>{codeBusy ? 'Applying…' : 'Apply code'}</button>
                    {codeMsg && <p role="status" className="aa-muted" style={{ color: codeMsg.ok ? 'var(--good, inherit)' : 'var(--bad, inherit)' }}>{codeMsg.text}</p>}
                </form>
            </Sheet>

            <MatchesSheet open={sheet === 'matches'} onClose={() => setSheet(null)} supply={supplyData} size={size}
                loading={supplyLoading} failed={!supplyData && (supplyService.isError || supplyProduct.isError)} />
            <WalletTopUp open={topup} onClose={() => setTopup(false)} wallet={wallet.data} shortfallPaise={shortfall} />
        </AALayout>
    )
}
