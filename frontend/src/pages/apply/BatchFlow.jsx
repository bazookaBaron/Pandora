import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { EVENTS, track } from '../../lib/analytics'
import { errorText } from '../../lib/errorText'
import { useConfirmTitles, useIndexSearch, useStartTitledBatch, useTitleSet } from '../../lib/allRoles'
import { num, rupees } from '../autoapply/ui'
import WalletTopUp from '../autoapply/WalletTopUp'
import { Btn, Empty, Err, Failed, Heading, RadioRows, Skeleton, plural, useDebounced } from './kit'
import { ratePaise, sameRate, useReady, useWallet } from './data'
import { SIZES, batchCost, sizeOf } from './paths'
import { FlowPage } from './Shell'

const ALL = { base: '/apply/new', home: '/apply', batch: (id) => `/apply/batch/${id}`, setup: '/apply/setup', roles: '/welcome/3?edit=1' }
/** The same steps inside the current Auto Apply pages (tech experience). */
export const TECH = { base: '/autoapply/buy', home: '/autoapply', batch: (id) => `/autoapply/batches/${id}?new=1`, setup: '/autoapply/account', roles: '/autoapply/account?step=role' }

/** Titles -> how many -> (too few) -> started. The step is in the URL, so Back and refresh work. */
export default function BatchFlow({ paths = ALL }) {
    const [params] = useSearchParams()
    const { me, ready } = useReady()
    const set = useTitleSet({ enabled: ready })
    const step = params.get('step')
    if (me.isError && !me.data) return <FlowPage back={paths.home} mid="New batch" n={1} of={2}><Failed err={me.error} onRetry={me.refetch} /></FlowPage>
    if (me.data && !ready) return <Navigate to={paths.setup} replace />
    if (set.isError && !set.data) {
        const noRoles = set.error?.code === 'roles_missing'
        return <FlowPage back={paths.home} mid="New batch" n={1} of={2}>{noRoles ? <Empty title="Choose your roles first" action={<Btn to={paths.roles}>Choose roles</Btn>}>We need at least one role to search for jobs.</Empty> : <Failed err={set.error} onRetry={set.refetch} />}</FlowPage>
    }
    if (!set.data) {
        return <FlowPage back={paths.home} mid="New batch" n={1} of={2}><div className="vr-head" role="status"><h1>Job titles we will search</h1><p className="vr-sub">Finding other names for your roles. This takes a few seconds.</p></div><Skeleton rows={6} /></FlowPage>
    }
    if ((step === 'size' || step === 'few') && !set.data.set.confirmed_at) return <Navigate to={paths.base} replace />
    if (step === 'size') return <SizeStep paths={paths} data={set.data} />
    if (step === 'few') return <FewStep paths={paths} data={set.data} />
    return <TitlesStep key={set.data.set.hash} paths={paths} data={set.data} />
}

const onTitles = (set) => set.titles.filter((t) => t.on).map((t) => t.t)

function TitlesStep({ paths, data }) {
    const navigate = useNavigate()
    const [params] = useSearchParams()
    const [titles, setTitles] = useState(data.set.titles)
    const [adding, setAdding] = useState(false)
    const [text, setText] = useState('')
    const [err, setErr] = useState(null)
    const confirm = useConfirmTitles()
    const all = useMemo(() => data.set.titles.map((t) => t.t), [data.set.titles])
    const counts = useIndexSearch(all)
    const picked = titles.filter((t) => t.on).map((t) => t.t)
    const slow = useDebounced(picked)
    const settled = slow.length === picked.length && slow.every((t, i) => t === picked[i])
    const total = useIndexSearch(slow, { enabled: slow.length > 0 })
    const n = settled && total.data ? total.data.total : null
    const counting = picked.length > 0 && (!settled || total.isPending)
    const toggle = (t) => { setErr(null); setTitles((l) => l.map((x) => (x.t === t ? { ...x, on: !x.on } : x))) }

    function add() {
        const t = text.replace(/\s+/g, ' ').trim()
        if (t.length < 2) { setErr('Type a job title.'); return }
        if (titles.some((x) => x.t.toLowerCase() === t.toLowerCase())) { setTitles((l) => l.map((x) => (x.t.toLowerCase() === t.toLowerCase() ? { ...x, on: true } : x))); setText(''); setAdding(false); setErr(null); return }
        if (titles.length >= 25) { setErr('A batch can search 25 titles at most.'); return }
        setTitles([...titles, { t, kind: 'same', on: true }]); setText(''); setAdding(false); setErr(null)
    }
    async function next() {
        setErr(null)
        try {
            await confirm.mutateAsync({ hash: data.set.hash, titles: titles.map(({ t, on }) => ({ t, on })) })
            track(EVENTS.TITLES_CONFIRMED, { same: titles.filter((t) => t.on && t.kind === 'same').length, close: titles.filter((t) => t.on && t.kind === 'close').length, jobs: n ?? undefined, source: data.set.source })
            const size = params.get('size')
            navigate(`${paths.base}?step=size${size ? `&size=${sizeOf(size)}` : ''}`)
        } catch (e) { setErr(errorText(e)) }
    }
    const group = (kind, label) => {
        const list = titles.filter((t) => t.kind === kind)
        return list.length > 0 && (
            <fieldset className="vr-field">
                <legend className="vr-sec-h" style={{ width: '100%', padding: 0, marginBottom: 6 }}><span className="vr-label">{label}</span>{counts.data && <span className="vr-small" aria-hidden="true">Jobs today</span>}</legend>
                <ul className="vr-cells">
                    {list.map((t) => {
                        const c = counts.data?.by_title?.[t.t] ?? (total.data?.by_title?.[t.t])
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
        <FlowPage back={paths.home} mid="New batch" n={1} of={2} foot={(
            <>
                <Err>{!adding && err}</Err>
                <p className="sys-sr" role="status">{counting ? 'Counting jobs' : n != null ? `${n} jobs match` : ''}</p>
                <Btn onClick={next} busy={confirm.isPending} disabled={!picked.length}>{!picked.length ? 'Tick at least one title' : counting ? 'Counting jobs…' : n ? `Continue with ${plural(n, 'job')}` : 'Continue'}</Btn>
                {!counting && n === 0 && <p className="vr-small">No job matches these titles right now. We keep looking after you start.</p>}
                {!counting && total.isError && <p className="vr-small">We could not count the jobs just now. You can still continue.</p>}
            </>
        )}>
            <div className="vr-head"><Heading focusKey="titles">Job titles we will search</Heading><p className="vr-sub">Companies name the same job differently. Untick any you don’t want.</p></div>
            {group('same', 'Same job')}
            {group('close', 'Close match')}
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
    const confirm = useConfirmTitles()
    const wallet = useWallet()
    const [err, setErr] = useState(null)
    const [topup, setTopup] = useState(null)       // { paise, body, titles }
    async function run(body, titles) {
        setErr(null)
        try {
            if (titles) await confirm.mutateAsync({ hash: set.hash, titles })
            const d = await start.mutateAsync({ hash: set.hash, ...body })
            track(EVENTS.BATCH_STARTED, { size: body.size, limit: body.limit, wider: !!body.remote })
            navigate(paths.batch(d.batch.id), { replace: true })
        } catch (e) {
            if (e?.code === 'insufficient_balance') setTopup({ paise: Number(e.body?.error?.shortfall_paise) || 0, body, titles })
            else if (e?.code === 'consent_required') navigate(paths.setup)
            else if (e?.code === 'titles_not_confirmed') navigate(paths.base)
            else setErr({ text: errorText(e), plan: e?.code === 'not_eligible' })
        }
    }
    const pay = (paise, body, titles) => { setErr(null); setTopup({ paise, body, titles }) }
    const sheet = <WalletTopUp key={topup ? topup.paise : 'x'} open={!!topup} wallet={wallet.data} shortfallPaise={topup?.paise || 0} onClose={() => setTopup(null)} onDone={() => { const t = topup; setTopup(null); if (t) void run(t.body, t.titles) }} />
    return { run, pay, sheet, wallet, busy: start.isPending || confirm.isPending, error: err && <Err>{err.text}{err.plan && <> <Link to="/pricing">See plans</Link></>}</Err> }
}

function useCost(size) {
    const { me } = useReady()
    const wallet = useWallet()
    const src = { me: me.data, wallet: wallet.data }
    const rate = ratePaise(src)
    return { rate, same: sameRate(src), ...batchCost({ size, ratePaise: rate, balancePaise: wallet.data?.balance_paise, minStartPaise: wallet.data?.min_start_paise }), balance: wallet.data?.balance_paise }
}

function SizeStep({ paths, data }) {
    const navigate = useNavigate()
    const [params, setParams] = useSearchParams()
    const size = sizeOf(params.get('size'))
    const s = useStart(paths, data.set)
    const c = useCost(size)
    const found = useIndexSearch(onTitles(data.set))
    const total = found.data?.total
    const few = total != null && total < size
    const upTo = c.same ? '' : 'up to '
    const go = () => {
        if (few) { track(EVENTS.BATCH_TOO_FEW, { size, jobs: total }); navigate(`${paths.base}?step=few&size=${size}`); return }
        if (c.add > 0) s.pay(c.add, { size })
        else void s.run({ size })
    }
    const w = s.wallet
    return (
        <FlowPage back={paths.base} mid="New batch" n={2} of={2} foot={w.data && c.rate && (
            <>
                {s.error}
                <Btn onClick={go} busy={s.busy}>{few ? 'Continue' : c.add > 0 ? `Add ${rupees(c.add)} and start` : 'Start applying'}</Btn>
                {!few && c.add > 0 && c.canStart && <button type="button" className="vr-link is-quiet" onClick={() => s.run({ size })} disabled={s.busy}>Start with the {rupees(c.balance)} in your wallet</button>}
            </>
        )}>
            <Heading focusKey="size">How many applications?</Heading>
            {w.isError && !w.data ? <Failed err={w.error} onRetry={w.refetch} /> : !w.data || !c.rate ? <Skeleton rows={5} /> : (
                <>
                    <fieldset className="vr-field"><legend className="sys-sr">Applications in this batch</legend>
                        <div className="vr-size">
                            {SIZES.map((n) => (
                                <label key={n} className={n === size ? 'is-on' : undefined}><input type="radio" name="size" value={n} checked={n === size} onChange={() => setParams({ step: 'size', size: String(n) }, { replace: true })} /><b>{n}</b><span>{upTo}{rupees(n * c.rate)}</span></label>
                            ))}
                        </div>
                    </fieldset>
                    <dl className="vr-sum">
                        <div><dt>{size} applications at {upTo}{rupees(c.rate)}</dt><dd>{rupees(c.cost)}</dd></div>
                        <div><dt>In your wallet</dt><dd>{rupees(c.balance)}</dd></div>
                        <div className="is-main"><dt>To add</dt><dd>{rupees(c.add)}</dd></div>
                    </dl>
                    <p className="vr-small">We set aside {upTo}{rupees(c.rate)} when we begin an application and take it only when that application is submitted. If it fails, the money goes back to your wallet. GST included.</p>
                </>
            )}
            {s.sheet}
        </FlowPage>
    )
}

function FewStep({ paths, data }) {
    const [params] = useSearchParams()
    const size = sizeOf(params.get('size'))
    const on = onTitles(data.set)
    const found = useIndexSearch(on)
    const more = data.set.titles.filter((t) => !t.on && t.kind === 'close').slice(0, 5).map((t) => t.t)
    const canWiden = more.length > 0 || !data.profile.remote
    const wide = useIndexSearch([...on, ...more], { remote: true, enabled: canWiden })
    const total = found.data?.total ?? null
    const wideN = wide.data?.total ?? null
    const [pick, setPick] = useState('wait')
    const s = useStart(paths, data.set)
    const nNow = Math.min(size, total ?? 0)
    const later = pick === 'only' ? 0 : pick === 'wider' && wideN != null ? Math.max(0, size - Math.min(size, wideN)) : size - nNow
    const now = pick === 'wider' && wideN != null ? Math.min(size, wideN) : nNow
    const c = useCost(pick === 'only' ? nNow : now)
    const { sheet } = s
    useEffect(() => { if (total === 0 && pick === 'only') setPick('wait') }, [total, pick])
    if (found.isError) return <Navigate to={`${paths.base}?step=size&size=${size}`} replace />
    if (total !== null && total >= size) return <Navigate to={`${paths.base}?step=size&size=${size}`} replace />
    function go() {
        const body = pick === 'only' ? { size, limit: nNow } : pick === 'wider' ? { size, remote: true } : { size }
        const titles = pick === 'wider' && more.length ? data.set.titles.map((t) => ({ t: t.t, on: t.on || more.includes(t.t) })) : undefined
        if (c.add > 0 && !c.canStart) s.pay(Math.max(c.add, c.rate || 0), body, titles)
        else void s.run(body, titles)
    }
    const upTo = c.same ? '' : 'up to '
    const bits = [!data.profile.remote && 'remote jobs', more.length > 0 && `these titles: ${more.join(', ')}`].filter(Boolean).join(' and ')
    const options = [
        { value: 'wait', label: total ? `Apply to ${total === 1 ? 'this 1' : `these ${total}`}, then wait` : 'Start and wait for new jobs', sub: 'We add new matches as they appear. If none come for 30 days the batch stops, and money you did not use goes back to your wallet.' },
        ...(canWiden ? [{ value: 'wider', label: 'Search wider', sub: `Adds ${bits}${wideN != null ? `. ${plural(wideN, 'match', 'matches')}` : wide.isPending ? '. Counting…' : ''}` }] : []),
        ...(total ? [{ value: 'only', label: `Apply to ${total} only`, sub: 'The batch ends there' }] : []),
    ]
    return (
        <FlowPage back={`${paths.base}?step=size&size=${size}`} mid={`Batch of ${size}`} foot={total !== null && c.rate && (
            <>{s.error}<Btn onClick={go} busy={s.busy}>{c.add > 0 && !c.canStart ? 'Add money and start' : 'Start applying'}</Btn><p className="vr-small">You pay {upTo}{rupees(c.rate)} only when we submit one.</p></>
        )}>
            {total === null || !c.rate ? <><Heading focusKey="wait">Counting your jobs</Heading><Skeleton rows={5} /></> : (
                <>
                    <div className="vr-head"><Heading focusKey="few">{total === 0 ? 'No jobs match right now' : `Only ${plural(total, 'job matches', 'jobs match')} right now`}</Heading><p className="vr-sub">You asked for {size}. We will not fill the rest with jobs that don’t fit.</p></div>
                    <RadioRows name="few" legend="What should we do?" options={options} value={pick} onChange={setPick} />
                    <dl className="vr-sum">
                        {now > 0 && <div><dt>{plural(now, 'application')} at {upTo}{rupees(c.rate)}</dt><dd>{rupees(now * c.rate)}</dd></div>}
                        {later > 0 && <div><dt>{now > 0 ? `The other ${later}, as jobs appear` : `${later} applications, as jobs appear`}</dt><dd>up to {rupees(later * c.rate)}</dd></div>}
                        <div><dt>In your wallet</dt><dd>{rupees(c.balance || 0)}</dd></div>
                    </dl>
                </>
            )}
            {sheet}
        </FlowPage>
    )
}
