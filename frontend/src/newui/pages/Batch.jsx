// One batch in full: how far it is, every application in it, and its bill.
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useAutoApplyRealtime, useBatch, useBatchAction, useBatches, useWallet } from '../../lib/useAutoApply'
import { Page, State } from '../kit'
import { count, rupees } from './jobs/format'
import { Fix, Sign, useMedia } from './autoapply/bits'
import { batchNames, canPause, canStop, day, doing, endOf, isActive, LANE, plain, priceOf, sizeOf, startedAt, time, toChoose, when, why } from './autoapply/data'
import { Alerts, Failed, Head, Notice, Rows, StopSheet } from './autoapply/parts'
import { fixFor, missingText } from './autoapply/setupLinks'
import Story from './autoapply/Story'
import { useRuns } from './autoapply/useRuns'
import './AutoApply.css'

const TopUp = lazy(() => import('./autoapply/TopUp'))
const ORDER = ['sent', 'fill', 'wait', 'not']
const STEP = 25
const EMPTY = { sent: 'Nothing sent yet. This updates on its own.', fill: 'No form is being filled in right now.', wait: 'Nothing is waiting.', not: 'Every job so far was sent.' }
const asks = (t) => t.status === 'needs_you' && t.reason_code !== 'verify_submission'

/** What the person should know or do first. */
function Top({ b, fresh, needs, detail, wallet, onAdd }) {
    const left = Math.max(0, sizeOf(b) - (Number(b.credits_used) || 0))
    const r = detail.retrigger
    if (needs) return <Notice text={`${count(needs, 'job')} ${needs === 1 ? 'needs' : 'need'} your answer.`}><Link className="au-btn" to="/autoapply/needs-you">Answer once</Link></Notice>
    if (b.status === 'waiting_funds') return wallet?.balance_paise >= wallet?.min_start_paise ? <Notice text="There is money in your wallet again. The batch goes on by itself shortly." />
        : <Notice text={`Wallet empty. Add money to go on. ${count(left, 'application')} left in this batch.`}><button type="button" className="au-btn" onClick={onAdd}>Add money</button></Notice>
    if (b.status === 'waiting_profile') {
        const m = missingText(b.waiting_detail?.missing)
        return <Notice text={`${fresh ? 'Started. ' : ''}Waiting for your details${m.length ? `: ${m.slice(0, 3).join(', ')}${m.length > 3 ? ` and ${m.length - 3} more` : ''}` : ''}.`}><Link className="au-btn" to={fixFor(b.waiting_detail?.missing)}>Finish your profile</Link></Notice>
    }
    if (fresh && isActive(b)) return <div className="au-new-b" role="status"><p><Sign s="sent" /><span><b>Started. We are finding jobs now.</b> You can close this page. We email you the moment a test, interview or offer arrives.</span></p><Alerts as="div" hideOn /></div>
    if (b.status === 'finished_partial' && r) return <p className="au-mail"><span>{count(r.remaining, 'application')} left unused. Nothing was charged for them. <Link className="au-link" to={`/autoapply/buy?${new URLSearchParams({ size: String(r.size), days: String(r.window_days), from: b.id })}`}>Start a new batch with {r.remaining === 1 ? 'it' : 'them'}</Link></span></p>
    return null
}

function Item({ t, on, onOpen }) {
    const w = t.lane === 'not' ? why(t) : null
    const at = endOf(t)
    return (
        <li className={`au-li${on ? ' au-on' : ''}`}>
            <button type="button" className="au-open au-open-b" onClick={() => onOpen(t)}>
                <Sign s={asks(t) ? 'todo' : t.lane} />
                <span className="au-n"><b>{t.title}</b><small>{t.company}{t.city ? `, ${t.city}` : ''}</small></span>
                <span className="au-out">{t.lane === 'fill' ? doing(t) : asks(t) ? 'Needs your answer' : t.lane === 'wait' ? (t.status === 'needs_you' ? 'Checking' : '') : at ? <time dateTime={at}>{day(at)}, {time(at)}</time> : ''}{t.confirmation_mail && <em>Confirmed by mail</em>}</span>
            </button>
            {w && <p className="au-sub au-whyl">{w.text} <Fix fix={w.fix} /></p>}
        </li>
    )
}

function Main({ b, detail, run, name, fresh, onAdd, wallet }) {
    const [lane, setLane] = useState(null)
    const [show, setShow] = useState(STEP)
    const [open, setOpen] = useState(null)
    const side = useMedia('(min-width: 1100px)')
    const v = run.view
    const n = v.n
    const cur = lane || ORDER.find((k) => n[k]) || 'sent'
    const list = cur === 'wait' ? [...v.lanes.wait].sort((x, y) => asks(y) - asks(x)) : v.lanes[cur]
    const rest = Math.max(0, n[cur] - list.length)
    const spare = toChoose(b, n)
    const story = open && Object.values(v.lanes).flat().find((t) => t.id === open)
    const state = detail.state || {}
    const price = priceOf(b)
    const total = Math.max(sizeOf(b), 1)
    const on = isActive(b)
    const live = plain(detail.live?.message)
    const refund = !detail.live && { refunded: Number(b.refund_paise) > 0 ? `Refunded ${rupees(b.refund_paise)}.` : 'This payment was refunded.', refund_due: 'This payment is being refunded.', refunding: 'This payment is being refunded.' }[b.status]
    const Row = (k, val) => <div key={k}><dt>{k}</dt><dd>{val}</dd></div>
    return (
        <div className={story && side ? 'au-beside' : undefined}>
            <Top b={b} fresh={fresh} needs={v.lanes.wait.filter(asks).length} detail={detail} wallet={wallet} onAdd={() => onAdd()} />
            <p className="au-now" role="status"><b className="num">{n.sent} of {sizeOf(b)} sent</b>{(live || refund) && <span>{live || refund}</span>}{!live && (state.can_restart || state.why) && <span>{state.label}{state.credits_left > 0 ? `, ${count(state.credits_left, 'application')} left` : ''}. {plain(state.why)}</span>}</p>
            <div className="au-track" aria-hidden="true">{ORDER.filter((k) => k !== 'not').map((k) => n[k] > 0 && <i key={k} className={`au-k-${k}`} style={{ width: `${Math.min(100, n[k] / total * 100)}%` }} />)}</div>
            <div className="au-split">
                <section aria-label="Applications">
                    <div className="au-kinds" role="group" aria-label="Show">{ORDER.map((k) => <button key={k} type="button" aria-pressed={cur === k} onClick={() => { setLane(k); setShow(STEP) }}><Sign s={k} />{LANE[k]}<b className="num">{n[k]}</b></button>)}</div>
                    <ul>{list.slice(0, show).map((t) => <Item key={t.id} t={t} on={open === t.id} onOpen={(x) => setOpen(x.id)} />)}</ul>
                    {list.length > show && <button type="button" className="au-btn au-more" onClick={() => setShow(show + STEP)}>Show {Math.min(STEP, list.length - show)} more</button>}
                    {cur === 'wait' && spare > 0 && <p className="au-zero">{count(spare, 'job')} still to be chosen.</p>}
                    {rest > 0 && list.length <= show && <p className="au-zero">{cur === 'not' ? `${count(rest, 'older one')} ${rest === 1 ? 'is' : 'are'} cleared after 30 days. Nothing was charged for ${rest === 1 ? 'it' : 'them'}.` : `${rest} more without details.`}</p>}
                    {!list.length && !rest && !(cur === 'wait' && spare) && <p className="au-zero">{EMPTY[cur]}</p>}
                </section>
                <aside className="au-facts" aria-label="Bill and dates">
                    <dl className="au-sum">
                        {Row(b.rate_paise != null ? 'Started' : 'Bought', when(startedAt(b)))}
                        {b.closed_at && Row('Ended', when(b.closed_at))}
                        {on && b.expires_at && Row('Ends at the latest', day(b.expires_at) === 'Today' ? new Date(b.expires_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : day(b.expires_at))}
                        {Row('Planned', count(sizeOf(b), 'application'))}
                        {price != null && Row('Price of each', rupees(price))}
                        {b.rate_paise == null && b.price_paise != null && Row('Paid', rupees(b.price_paise))}
                        {price != null ? <div className="au-tot"><dt>Paid for {n.sent} sent</dt><dd>{rupees(n.sent * price)}</dd></div> : <div className="au-tot"><dt>Used</dt><dd>{count(Number(b.credits_used) || 0, 'application')}</dd></div>}
                    </dl>
                    <p className="au-sub">{b.rate_paise != null ? 'You are only charged for applications we submit.' : 'Credits are only used for submitted applications.'}</p>
                    {Number(b.credits_used) > 0 && <Link className="au-btn" to={`/autoapply/batches/${b.id}/answers`}>Answers we used</Link>}
                </aside>
            </div>
            {story && <Story key={story.id} t={story} b={b} name={name} side={side} onClose={() => setOpen(null)} />}
        </div>
    )
}

export default function Batch() {
    const { id } = useParams()
    const [params] = useSearchParams()
    const live = useAutoApplyRealtime()
    const q = useBatch(id, { live })
    const all = useBatches({ live }).data?.batches
    const wallet = useWallet().data
    const act = useBatchAction()
    const [topup, setTopup] = useState(null)
    const [stopping, setStopping] = useState(false)
    const b = q.data?.batch
    const run = useRuns(b ? [b] : []).get(b?.id)
    // the chosen jobs of a cart batch change together with its numbers
    const key = JSON.stringify([q.data?.counts, b?.status])
    const seen = useRef(key)
    useEffect(() => { if (seen.current !== key) { seen.current = key; run?.again() } }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
    const name = (all && batchNames(all).get(id)) || (b ? `Batch of ${when(startedAt(b))}` : 'Batch')
    const can = q.data?.state?.can_restart && b.status !== 'waiting_profile'
    const go = (action) => act.mutate({ id, action }, { onError: (e) => { if (e.code === 'insufficient_balance') setTopup(e.body?.error?.shortfall_paise || 0) } })
    const gone = q.error?.status === 404 && q.error?.code !== 'not_enabled'
    const Act = (t, action) => <button key={action} type="button" className="au-btn" disabled={act.isPending} onClick={() => (action === 'cancel' ? setStopping(true) : go(action))}>{t}</button>
    return (
        <Page name="auto" title={name}>
            <div className="au-w">
                <Head title={name}>{b && <span className="au-opts">
                    {can && Act(isActive(b) ? 'Search again' : 'Restart', 'restart')}
                    {canPause(b) && Act('Pause', 'pause')}
                    {b.status === 'paused' && Act('Resume', 'resume')}
                    {canStop(b) && Act('Stop', 'cancel')}
                </span>}</Head>
                {b && run?.view ? <Main b={b} detail={q.data} run={run} name={name} fresh={!!params.get('new')} wallet={wallet} onAdd={() => setTopup(0)} />
                    : gone || (q.data && !b) ? <State title="Batch not found">It may belong to another account.<div><Link className="nui-btn" to="/autoapply">Open Auto Apply</Link></div></State>
                        : q.error ? <Failed title="This batch did not load" error={q.error} onRetry={q.refetch} /> : <Rows n={6} />}
            </div>
            {stopping && b && <StopSheet name={name} left={Math.max(0, sizeOf(b) - (Number(b.credits_used) || 0) - (run?.view?.n.fill || 0))} onClose={() => setStopping(false)} onStop={() => { setStopping(false); go('cancel') }} />}
            {topup !== null && <Suspense fallback={null}><TopUp shortfallPaise={topup} onClose={() => setTopup(null)} /></Suspense>}
        </Page>
    )
}
