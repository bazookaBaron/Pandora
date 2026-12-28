import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { EVENTS, track } from '../../lib/analytics'
import { errorText } from '../../lib/errorText'
import { useConfirmTitles, useIndexSearch, useStartTitledBatch, useTitleSet } from '../../lib/allRoles'
import { num, rupees } from '../autoapply/ui'
import WalletTopUp from '../autoapply/WalletTopUp'
import AmountSlider from '../../components/shared/AmountSlider'
import { Btn, Empty, Err, Failed, Heading, Skeleton, plural, useDebounced } from './kit'
import { COUNTRY, ratePaise, sameRate, useReady, useWallet } from './data'
import { forgetRole, pickedRole, withPickedRole } from '../../lib/marketPrefill'
import { MAX_SIZE, batchCost, mergeTitles, reachTitles, sizeOf } from './paths'
import { FlowPage } from './Shell'

const ALL = { base: '/apply/new', home: '/apply', batch: (id) => `/apply/batch/${id}`, setup: '/apply/setup', roles: '/welcome/3?edit=1' }
/** The same steps inside the current Auto Apply pages (tech experience). */
export const TECH = { base: '/autoapply/buy', home: '/autoapply', batch: (id) => `/autoapply/batches/${id}?new=1`, setup: '/autoapply/account', roles: '/autoapply/account?step=role' }

/** Titles -> how many -> started. The step is in the URL, so Back and refresh work. */
export default function BatchFlow({ paths = ALL }) {
    const [params] = useSearchParams()
    const { me, ready } = useReady()
    const set = useTitleSet({ enabled: ready })
    const step = params.get('step')
    if (me.isError && !me.data) return <FlowPage back={paths.home} mid="Start applying" n={1} of={2}><Failed err={me.error} onRetry={me.refetch} /></FlowPage>
    if (me.data && !ready) return <Navigate to={paths.setup} replace />
    if (set.isError && !set.data) {
        const noRoles = set.error?.code === 'roles_missing'
        return <FlowPage back={paths.home} mid="Start applying" n={1} of={2}>{noRoles ? <Empty title="Choose your roles first" action={<Btn to={paths.roles}>Choose roles</Btn>}>We need at least one role to search for jobs.</Empty> : <Failed err={set.error} onRetry={set.refetch} />}</FlowPage>
    }
    if (!set.data) {
        return <FlowPage back={paths.home} mid="Start applying" n={1} of={2}><div className="vr-head" role="status"><h1>Job titles we will search</h1><p className="vr-sub">Opening your list.</p></div><Skeleton rows={6} /></FlowPage>
    }
    if (step === 'size' && !set.data.set.confirmed_at) return <Navigate to={paths.base} replace />
    if (step === 'size') return <SizeStep paths={paths} data={set.data} />
    return <TitlesStep key={set.data.set.hash} paths={paths} data={set.data} />
}

const placeOf = (profile) => COUNTRY[profile?.country] || 'your country'

function TitlesStep({ paths, data }) {
    const navigate = useNavigate()
    const [params] = useSearchParams()
    // coming from a market page: that role is added and ticked, the others are left for the user to tick
    const [role] = useState(() => pickedRole())
    const [titles, setTitles] = useState(() => withPickedRole(data.set.titles, role))
    const [adding, setAdding] = useState(false)
    const [text, setText] = useState('')
    const [err, setErr] = useState(null)
    const confirm = useConfirmTitles()
    // the AI's list comes a few seconds after the first one: new names are added, nothing the user sees goes away
    useEffect(() => { setTitles((cur) => mergeTitles(cur, role ? data.set.titles.map((t) => ({ ...t, on: false })) : data.set.titles)) }, [data.set.titles, role])
    const names = useDebounced(useMemo(() => titles.map((t) => t.t).join('|'), [titles]))
    const counts = useIndexSearch(useMemo(() => names.split('|').filter(Boolean), [names]), { wide: true })
    const reach = useDebounced(reachTitles(titles).join('|'))
    const total = useIndexSearch(useMemo(() => reach.split('|').filter(Boolean), [reach]), { wide: true })     // ready for the next step too
    const picked = titles.filter((t) => t.on).map((t) => t.t)
    const n = total.data ? total.data.total : null
    const place = placeOf(data.profile)
    const toggle = (t) => { setErr(null); setTitles((l) => l.map((x) => (x.t === t ? { ...x, on: !x.on } : x))) }

    function add() {
        const t = text.replace(/\s+/g, ' ').trim()
        if (t.length < 2) { setErr('Type a job title.'); return }
        if (titles.some((x) => x.t.toLowerCase() === t.toLowerCase())) { setTitles((l) => l.map((x) => (x.t.toLowerCase() === t.toLowerCase() ? { ...x, on: true } : x))); setText(''); setAdding(false); setErr(null); return }
        if (titles.length >= 25) { setErr('We search 25 titles at most.'); return }
        setTitles([...titles, { t, kind: 'same', on: true }]); setText(''); setAdding(false); setErr(null)
    }
    async function next() {
        setErr(null)
        try {
            await confirm.mutateAsync({ hash: data.set.hash, titles: titles.map(({ t, on, kind }) => ({ t, on, kind })) })
            track(EVENTS.TITLES_CONFIRMED, { same: titles.filter((t) => t.on && t.kind === 'same').length, close: titles.filter((t) => t.on && t.kind === 'close').length, jobs: n ?? undefined, source: data.set.source })
            const size = params.get('size')
            forgetRole()
            navigate(`${paths.base}?step=size${size ? `&size=${sizeOf(size)}` : ''}${role ? '&only=1' : ''}`)
        } catch (e) { setErr(errorText(e)) }
    }
    const group = (kind, label, hint) => {
        const list = titles.filter((t) => t.kind === kind)
        return list.length > 0 && (
            <fieldset className="vr-field">
                <legend className="vr-sec-h" style={{ width: '100%', padding: 0, marginBottom: 6 }}><span className="vr-label">{label}</span>{counts.data && <span className="vr-small" aria-hidden="true">Jobs today</span>}</legend>
                {hint && <p className="vr-small" style={{ margin: '0 0 6px' }}>{hint}</p>}
                <ul className="vr-cells">
                    {list.map((t) => {
                        const c = counts.data?.by_title?.[t.t] ?? total.data?.by_title?.[t.t]
                        return (
                            <li key={t.t}><label className="vr-cell"><input type="checkbox" checked={t.on} onChange={() => toggle(t.t)} /><span className="vr-row-t">{t.t}</span>
                                <span className="vr-row-e">{c != null ? <>{num(c)}<span className="sys-sr"> jobs</span></> : counts.isPending ? <span className="vr-sk" style={{ width: 28, height: 14 }} /> : ''}</span></label></li>
                        )
                    })}
                </ul>
            </fieldset>
        )
    }
    return (
        <FlowPage back={paths.home} mid="Start applying" n={1} of={2} foot={(
            <>
                <Err>{!adding && err}</Err>
                <Btn onClick={next} busy={confirm.isPending} disabled={!picked.length}>{picked.length ? 'Continue' : 'Tick at least one title'}</Btn>
                <p className="vr-small" role="status">{!picked.length ? '' : n ? `${plural(n, 'job')} in ${place} today, close titles included` : n === 0 ? 'No job matches these titles today. We keep looking after you start.' : total.isError ? '' : 'Counting jobs. You can continue.'}</p>
            </>
        )}>
            <div className="vr-head"><Heading focusKey="titles">Job titles we will search</Heading><p className="vr-sub">Companies name the same job differently. Untick any you don’t want.</p></div>
            {role && <p className="vr-small" role="status">We ticked only “{role}”. Your other titles are unticked now and stay so until you tick them again.</p>}
            {group('same', 'Same job')}
            {group('close', 'Close match', 'Unticked ones are used only if the others run out. You can turn that off next.')}
            {data.pending && <p className="vr-small" role="status">Looking for more names. They are added here.</p>}
            {adding ? (
                <div className="vr-field">
                    <label className="vr-label" htmlFor="new-title">Add a title</label>
                    <input id="new-title" className="vr-input" autoFocus value={text} maxLength={60} autoComplete="off" aria-invalid={!!err} aria-describedby={err ? 'new-title-e' : undefined}
                        onChange={(e) => { setText(e.target.value); setErr(null) }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } if (e.key === 'Escape') { setAdding(false); setErr(null) } }} />
                    <Err id="new-title-e">{err}</Err>
                    <div className="vr-bar"><Btn auto line onClick={add}>Add title</Btn><button type="button" className="vr-link is-quiet" onClick={() => { setAdding(false); setText(''); setErr(null) }}>Cancel</button></div>
                </div>
            ) : <button type="button" className="vr-link" style={{ alignSelf: 'flex-start' }} onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" />Add a title</button>}
        </FlowPage>
    )
}

/** Start with the wallet money that is there; asks for more only when needed. */
function useStart(paths, set) {
    const navigate = useNavigate()
    const start = useStartTitledBatch()
    const wallet = useWallet()
    const [err, setErr] = useState(null)
    const [topup, setTopup] = useState(null)       // { paise, body }
    async function run(body) {
        setErr(null)
        try {
            const d = await start.mutateAsync({ hash: set.hash, ...body })
            track(EVENTS.BATCH_STARTED, { size: body.size, wider: body.wide !== false })
            navigate(paths.batch(d.batch.id), { replace: true })
        } catch (e) {
            if (e?.code === 'insufficient_balance') setTopup({ paise: Number(e.body?.error?.shortfall_paise) || 0, body })
            else if (e?.code === 'consent_required') navigate(paths.setup)
            else if (e?.code === 'titles_not_confirmed') navigate(paths.base)
            else setErr({ text: errorText(e), plan: e?.code === 'not_eligible' })
        }
    }
    const pay = (paise, body) => { setErr(null); setTopup({ paise, body }) }
    const sheet = <WalletTopUp key={topup ? topup.paise : 'x'} open={!!topup} wallet={wallet.data} shortfallPaise={topup?.paise || 0} onClose={() => setTopup(null)} onDone={() => { const t = topup; setTopup(null); if (t) void run(t.body) }} />
    return { run, pay, sheet, wallet, busy: start.isPending, error: err && <Err>{err.text}{err.plan && <> <Link to="/pricing">See plans</Link></>}</Err> }
}

function useCost(size) {
    const { me } = useReady()
    const wallet = useWallet()
    const src = { me: me.data, wallet: wallet.data }
    const rate = ratePaise(src)
    return { rate, same: sameRate(src), ...batchCost({ size, ratePaise: rate, balancePaise: wallet.data?.balance_paise, minStartPaise: wallet.data?.min_start_paise, minTopupPaise: wallet.data?.min_topup_paise }), balance: wallet.data?.balance_paise }
}

function SizeStep({ paths, data }) {
    const [params, setParams] = useSearchParams()
    const [size, setSize] = useState(() => sizeOf(params.get('size')))
    // one role picked on a market page: close titles of other roles are not used unless the user asks
    const [wide, setWide] = useState(() => params.get('only') !== '1')
    const kept = useDebounced(size)
    // the slider moves fast: the address (for Back and refresh) follows when it rests
    useEffect(() => { if (params.get('size') !== String(kept)) setParams({ step: 'size', size: String(kept), ...(params.get('only') === '1' ? { only: '1' } : {}) }, { replace: true }) }, [kept, params, setParams])
    const s = useStart(paths, data.set)
    const c = useCost(size)
    const on = data.set.titles.filter((t) => t.on).map((t) => t.t)
    const close = data.set.titles.filter((t) => !t.on && t.kind === 'close').map((t) => t.t)
    const found = useIndexSearch(wide ? [...on, ...close] : on, { wide: true })
    const total = found.data?.total
    const upTo = c.same ? '' : 'up to '
    const body = { size, ...(wide ? {} : { wide: false }) }
    const go = () => {
        if (total != null && total < size) track(EVENTS.BATCH_TOO_FEW, { size, jobs: total })
        if (c.add > 0) s.pay(c.add, body)
        else void s.run(body)
    }
    const w = s.wallet
    const place = placeOf(data.profile)
    return (
        <FlowPage back={paths.base} mid="Start applying" n={2} of={2} foot={w.data && c.rate && (
            <>
                {s.error}
                <Btn onClick={go} busy={s.busy}>{c.add > 0 ? `Add ${rupees(c.add)} and start` : `Start ${plural(size, 'application')}`}</Btn>
                {c.add > 0 && c.canStart && <button type="button" className="vr-link is-quiet" onClick={() => s.run(body)} disabled={s.busy}>Start with the {rupees(c.balance)} in your wallet</button>}
            </>
        )}>
            <Heading focusKey="size">How many applications?</Heading>
            {w.isError && !w.data ? <Failed err={w.error} onRetry={w.refetch} /> : !w.data || !c.rate ? <Skeleton rows={5} /> : (
                <>
                    <AmountSlider value={size} onChange={setSize} max={MAX_SIZE} disabled={s.busy} label="How many applications" />
                    <p className="vr-small" role="status">{total == null ? (found.isError ? 'We could not count the jobs just now. You can still start.' : 'Counting jobs…')
                        : total >= size ? `${plural(total, 'job matches', 'jobs match')} in ${place} today. Your cities come first.`
                            : `${plural(total, 'job matches', 'jobs match')} in ${place} today. We apply to ${total === 1 ? 'it' : 'those'} first, then to new ones as they appear. Money you don’t use stays yours.`}</p>
                    {close.length > 0 && (
                        <ul className="vr-cells"><li style={{ gridColumn: '1 / -1' }}><label className="vr-cell"><input type="checkbox" checked={wide} onChange={(e) => setWide(e.target.checked)} />
                            <span className="vr-row-t"><strong>Use close titles if these run out</strong><small>{close.slice(0, 3).join(', ')}{close.length > 3 ? ` and ${close.length - 3} more` : ''}. Only in {place}.</small></span></label></li></ul>
                    )}
                    <dl className="vr-sum">
                        <div><dt>{plural(size, 'application')} at {upTo}{rupees(c.rate)}</dt><dd>{rupees(c.cost)}</dd></div>
                        <div><dt>In your wallet</dt><dd>{rupees(c.balance)}</dd></div>
                        <div className="is-main"><dt>To add{c.add > c.cost - c.balance ? ` (smallest top-up)` : ''}</dt><dd>{rupees(c.add)}</dd></div>
                    </dl>
                    <p className="vr-small">We set aside {upTo}{rupees(c.rate)} when we begin an application and take it only when that application is submitted. If it fails, the money goes back to your wallet. GST included.</p>
                </>
            )}
            {s.sheet}
        </FlowPage>
    )
}
