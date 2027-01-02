// "Let Vloombox pick jobs": the job titles to search, then how many. The step is in the address, so Back and refresh work.
// Same flow for every role. Money is set aside per application and taken only when it is sent; the server decides, this page only shows.
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { EVENTS, track } from '../../lib/analytics'
import { useConfirmTitles, useIndexSearch, useStartTitledBatch, useTitleSet } from '../../lib/allRoles'
import { forgetRole, pickedRole, withPickedRole } from '../../lib/marketPrefill'
import { useWallet } from '../../lib/useAutoApply'
import { COUNTRY, ratePaise, sameRate, useReady } from '../../pages/apply/data'
import { batchCost, MAX_SIZE, mergeTitles, MIN_SIZE, reachTitles, sizeOf } from '../../pages/apply/paths'
import { errorText, Icon, Page, Sk, State } from '../kit'
import { count, rupees } from './jobs/format'
import Coupon from './autoapply/Coupon'
import { Failed, Head, Notice, Rows } from './autoapply/parts'
import './AutoApply.css'

const TopUp = lazy(() => import('./autoapply/TopUp'))
const BASE = '/autoapply/buy'
const SETUP = '/profile?open=finish&next=buy'
const placeOf = (profile) => COUNTRY[profile?.country] || 'your country'

function useLate(value, ms = 350) {
    const [v, setV] = useState(value)
    useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t) }, [value, ms])
    return v
}
/** The heading takes the focus when a step opens, so a screen reader reads the new step. */
function useStepFocus() {
    const ref = useRef(null)
    useEffect(() => { ref.current?.querySelector('h1')?.focus({ preventScroll: true }); window.scrollTo(0, 0) }, [])
    return ref
}

function Titles({ data }) {
    const navigate = useNavigate()
    const [params] = useSearchParams()
    const [role] = useState(() => pickedRole())
    const [titles, setTitles] = useState(() => withPickedRole(data.set.titles, role))
    const [text, setText] = useState('')
    const [err, setErr] = useState({}) // { add } or { save }
    const confirm = useConfirmTitles()
    const root = useStepFocus()
    // a better list can arrive while this one is open: keep every row and tick, add the new names
    useEffect(() => { setTitles((cur) => mergeTitles(cur, role ? data.set.titles.map((t) => ({ ...t, on: false })) : data.set.titles)) }, [data.set.titles, role])
    const names = useLate(useMemo(() => titles.map((t) => t.t).join('|'), [titles]))
    const counts = useIndexSearch(useMemo(() => names.split('|').filter(Boolean), [names]), { wide: true })
    const reach = useLate(reachTitles(titles).join('|'))
    const total = useIndexSearch(useMemo(() => reach.split('|').filter(Boolean), [reach]), { wide: true })
    const picked = titles.filter((t) => t.on).length
    const n = total.data ? total.data.total : null
    const place = placeOf(data.profile)
    const toggle = (t) => { setErr({}); setTitles((l) => l.map((x) => (x.t === t ? { ...x, on: !x.on } : x))) }

    function add(e) {
        e.preventDefault()
        const t = text.replace(/\s+/g, ' ').trim()
        const same = (x) => x.t.toLowerCase() === t.toLowerCase()
        if (t.length < 2) return setErr({ add: 'Type a job title.' })
        if (titles.some(same)) setTitles((l) => l.map((x) => (same(x) ? { ...x, on: true } : x)))
        else if (titles.length >= 25) return setErr({ add: 'We search 25 titles at most.' })
        else setTitles([...titles, { t, kind: 'same', on: true }])
        setText('')
        setErr({})
    }
    async function next() {
        setErr({})
        try {
            await confirm.mutateAsync({ hash: data.set.hash, titles: titles.map(({ t, on, kind }) => ({ t, on, kind })) })
            const on = (kind) => titles.filter((t) => t.on && t.kind === kind).length
            track(EVENTS.TITLES_CONFIRMED, { same: on('same'), close: on('close'), jobs: n ?? undefined, source: data.set.source })
            const size = params.get('size')
            forgetRole()
            navigate(`${BASE}?step=size${size ? `&size=${sizeOf(size)}` : ''}${role ? '&only=1' : ''}`)
        } catch (e) { setErr({ save: errorText(e) }) }
    }
    const group = (kind, label, hint) => {
        const list = titles.filter((t) => t.kind === kind)
        return list.length > 0 && (
            <fieldset className="au-names">
                <legend>{label}</legend>
                {hint && <p className="au-sub">{hint}</p>}
                <ul>{list.map((t) => {
                    const c = counts.data?.by_title?.[t.t] ?? total.data?.by_title?.[t.t]
                    return <li key={t.t}><label><input type="checkbox" checked={t.on} onChange={() => toggle(t.t)} /><span>{t.t}</span>{c != null ? <small className="num">{count(c)}</small> : counts.isPending ? <Sk w={34} /> : null}</label></li>
                })}</ul>
            </fieldset>
        )
    }
    return (
        <div ref={root}>
            <Head title="Job titles we will search" />
            {role && <p className="au-sub" role="status">We ticked only “{role}”. Your other titles are unticked now and stay so until you tick them again.</p>}
            {group('same', 'Same job, different names')}
            {group('close', 'Close to it', 'Unticked ones are used only if the others run out. You can turn that off next.')}
            {data.pending && <p className="au-sub" role="status">Looking for more names. They are added here.</p>}
            <form className="au-addt" onSubmit={add}>
                <label><span className="vh">Another job title</span><input value={text} maxLength={60} autoComplete="off" placeholder="Another job title" aria-invalid={!!err.add} aria-describedby={err.add ? 'au-addt-e' : undefined} onChange={(e) => { setText(e.target.value); setErr({}) }} /></label>
                <button className="au-btn"><Icon name="plus" />Add</button>
                {err.add && <p className="au-bad" id="au-addt-e" role="alert">{err.add}</p>}
            </form>
            <div className="au-foot">
                <p role="status">{!picked ? 'Tick at least one title.' : n ? `${count(n)} in ${place} today, close titles included` : n === 0 ? 'No job matches these titles today. We keep looking after you start.' : total.isError ? '' : 'Counting jobs. You can continue.'}</p>
                <button type="button" className="au-btn au-pri" disabled={!picked || confirm.isPending} onClick={next}>{confirm.isPending ? 'Saving' : 'Continue'}</button>
                {err.save && <p className="au-bad" role="alert">{err.save}</p>}
            </div>
        </div>
    )
}

function Size({ data, me }) {
    const navigate = useNavigate()
    const [params, setParams] = useSearchParams()
    const [size, setSize] = useState(() => sizeOf(params.get('size')))
    const [typed, setTyped] = useState(null) // text of the number field while it is being edited
    const [wide, setWide] = useState(() => params.get('only') !== '1')
    const [err, setErr] = useState(null)
    const [topup, setTopup] = useState(null) // { paise, body }: start goes on after the payment
    const root = useStepFocus()
    const start = useStartTitledBatch()
    const wallet = useWallet()
    const w = wallet.data
    const kept = useLate(size)
    useEffect(() => { if (params.get('size') !== String(kept)) setParams({ step: 'size', size: String(kept), ...(params.get('only') === '1' ? { only: '1' } : {}) }, { replace: true }) }, [kept, params, setParams])
    const src = { me, wallet: w }
    const rate = ratePaise(src)
    const upTo = sameRate(src) ? '' : 'up to '
    const c = batchCost({ size, ratePaise: rate, balancePaise: w?.balance_paise, minStartPaise: w?.min_start_paise, minTopupPaise: w?.min_topup_paise })
    const on = data.set.titles.filter((t) => t.on).map((t) => t.t)
    const close = data.set.titles.filter((t) => !t.on && t.kind === 'close').map((t) => t.t)
    const found = useIndexSearch(wide ? [...on, ...close] : on, { wide: true })
    const total = found.data?.total
    const place = placeOf(data.profile)
    const body = { size, ...(wide ? {} : { wide: false }) }
    const busy = start.isPending

    async function run(what) {
        setErr(null)
        try {
            const d = await start.mutateAsync({ hash: data.set.hash, ...what })
            track(EVENTS.BATCH_STARTED, { size: what.size, wider: what.wide !== false })
            navigate(`/autoapply/batches/${d.batch.id}?new=1`, { replace: true })
        } catch (e) {
            if (e?.code === 'insufficient_balance') setTopup({ paise: Number(e.body?.error?.shortfall_paise) || 0, body: what })
            else if (e?.code === 'consent_required') navigate(SETUP)
            else if (e?.code === 'titles_not_confirmed') navigate(BASE)
            else setErr({ text: errorText(e), plan: e?.code === 'not_eligible' })
        }
    }
    const go = () => {
        if (total != null && total < size) track(EVENTS.BATCH_TOO_FEW, { size, jobs: total })
        if (c.add > 0) { setErr(null); setTopup({ paise: c.add, body }) } else void run(body)
    }
    const type = (v) => { setTyped(v); const n = Number(v); if (Number.isInteger(n) && n >= MIN_SIZE && n <= MAX_SIZE) setSize(n) }
    return (
        <div ref={root}>
            <Head title="How many applications?" back={BASE} backText="Job titles" />
            {wallet.isError && !w ? <Failed title="Your wallet did not load" error={wallet.error} onRetry={wallet.refetch} /> : !w || !rate ? <Rows /> : (
                <div className="au-plan">
                    <div>
                        <div className="au-size">
                            <input type="number" inputMode="decimal" aria-label="Number of applications" min={MIN_SIZE} max={MAX_SIZE} step={1} value={typed ?? size} disabled={busy} onChange={(e) => type(e.target.value)} onBlur={() => setTyped(null)} />
                            <input type="range" aria-label="Number of applications" min={MIN_SIZE} max={MAX_SIZE} value={size} disabled={busy} onChange={(e) => { setTyped(null); setSize(Number(e.target.value)) }} />
                            <small className="num" aria-hidden="true"><span>{MIN_SIZE}</span><span>{MAX_SIZE}</span></small>
                        </div>
                        <p className="au-sub" role="status">{total == null ? (found.isError ? 'We could not count the jobs just now. You can still start.' : 'Counting jobs…')
                            : `${count(total)} ${total === 1 ? 'matches' : 'match'} in ${place} today. ${total >= size ? 'Your cities come first.' : `We apply to ${total === 1 ? 'it' : 'those'} first, then to new ones as they appear. Money you don’t use stays yours.`}`}</p>
                        {close.length > 0 && <label className="au-wider"><input type="checkbox" checked={wide} disabled={busy} onChange={(e) => setWide(e.target.checked)} /><span>Use close titles if these run out<small>{close.slice(0, 3).join(', ')}{close.length > 3 ? ` and ${close.length - 3} more` : ''}. Only in {place}.</small></span></label>}
                    </div>
                    <section className="au-bill" aria-label="Cost">
                        <dl className="au-sum">
                            <div><dt>{count(size, 'application')} at {upTo}{rupees(rate)}</dt><dd>{rupees(c.cost)}</dd></div>
                            <div><dt>In your wallet</dt><dd>{rupees(w.balance_paise)}</dd></div>
                            <div className="au-tot"><dt>To add{c.add > 0 && c.add > c.cost - w.balance_paise ? ' (smallest top-up)' : ''}</dt><dd>{rupees(c.add)}</dd></div>
                        </dl>
                        {err && <p className="au-bad" role="alert">{err.text}{err.plan && <> <Link className="au-link" to="/pricing">See plans</Link></>}</p>}
                        <button type="button" className="au-btn au-pri" disabled={busy} onClick={go}>{busy ? 'Starting' : c.add > 0 ? `Add ${rupees(c.add)} and start` : `Start ${count(size, 'application')}`}</button>
                        {c.add > 0 && c.canStart && <button type="button" className="au-link" disabled={busy} onClick={() => run(body)}>Start with the {rupees(w.balance_paise)} in your wallet</button>}
                        <p className="au-sub">We set aside {upTo}{rupees(rate)} when we begin an application and take it only when that application is submitted. If it fails, the money goes back to your wallet. GST included.</p>
                        <Coupon />
                    </section>
                </div>
            )}
            {topup && <Suspense fallback={null}><TopUp shortfallPaise={topup.paise} onClose={() => setTopup(null)} onPaid={() => { void run(topup.body) }} /></Suspense>}
        </div>
    )
}

function Flow() {
    const [params] = useSearchParams()
    const { me, ready } = useReady()
    const set = useTitleSet({ enabled: ready })
    const step = params.get('step')
    const top = <Head title="Let Vloombox pick jobs" />
    if (me.isError && !me.data) return <>{top}<Failed title="This did not load" error={me.error} onRetry={me.refetch} /></>
    if (me.data && !ready) return <Navigate to={SETUP} replace />
    if (set.isError && !set.data) return <>{top}{set.error?.code === 'roles_missing'
        ? <State title="Choose your roles first">We need at least one role to search for jobs.<div><Link className="nui-btn" to="/profile?open=want&next=buy">Choose roles</Link></div></State>
        : <Failed title="The job titles did not load" error={set.error} onRetry={set.refetch} />}</>
    if (!set.data) return <><Head title="Job titles we will search" /><p className="vh" role="status">Opening your list.</p><Rows n={6} /></>
    const plan = me.data.eligible === false && <Notice text="Starting a batch needs a Pro or Max plan."><Link className="au-btn" to="/pricing">See plans</Link></Notice>
    if (step === 'size' && !set.data.set.confirmed_at) return <Navigate to={BASE} replace />
    return <>{plan}{step === 'size' ? <Size data={set.data} me={me.data} /> : <Titles key={set.data.set.hash} data={set.data} />}</>
}

export default function BuyBatch() {
    return <Page name="auto" title="Let Vloombox pick jobs"><div className="au-w au-narrow"><Flow /></div></Page>
}
