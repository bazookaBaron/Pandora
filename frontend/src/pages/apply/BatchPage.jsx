import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Check } from 'lucide-react'
import { ACTIVE_BATCH, num } from '../autoapply/ui'
import { errorText } from '../../lib/errorText'
import { useBatch, useBatchAction } from '../../lib/useAutoApply'
import { Btn, Card, Empty, Err, Failed, Heading, Meter, Pill, Skeleton, plural } from './kit'
import { batchNumbers, dayLabel, useWallet } from './data'
import { TaskRows, tasksToShow } from './TaskRows'
import { FlowPage } from './Shell'
import WalletTopUp from '../autoapply/WalletTopUp'

const PAUSABLE = ['shortlisting', 'review', 'running', 'waiting_supply', 'waiting_profile', 'waiting_funds', 'paid']
const ASK = {
    pause: ['Pause this batch?', 'Nothing new is sent until you resume.', 'Pause'],
    cancel: ['Stop this batch for good?', 'Applications already sent stay charged. Nothing else is.', 'Stop batch'],
}

/** What the server knows about the search so far. Only finished steps and real numbers are shown. */
export function searchSteps(batch, counts = {}) {
    const n = (k) => Number(counts?.[k]) || 0
    const chosen = n('shortlisted') + n('queued')
    const moving = n('claimed') + n('running') + n('waiting_code') + n('submitting') + n('applied') + n('needs_you') + n('failed') + n('skipped')
    const titles = (batch?.titles || []).length
    const at = moving ? 3 : chosen ? 2 : batch?.index_searched_at ? 1 : 0
    return { at, steps: [
        { t: 'Search our job list', sub: titles ? plural(titles, 'job title') : null },
        { t: 'Choose the best jobs', sub: chosen ? `${num(chosen)} chosen so far` : 'Newest and closest to your resume first' },
        { t: 'Apply', sub: 'Usually starts within 30 minutes' },
    ] }
}

function Actions({ batch, state }) {
    const act = useBatchAction({ meta: { inlineError: true } })
    const wallet = useWallet()
    const [ask, setAsk] = useState(null)
    const [topup, setTopup] = useState(0)
    const [err, setErr] = useState(null)
    const run = (action) => { setErr(null); act.mutate({ id: batch.id, action }, { onSuccess: () => setAsk(null), onError: (e) => { if (e?.code === 'insufficient_balance') setTopup(Number(e.body?.error?.shortfall_paise) || 1); else setErr(errorText(e)) } }) }
    const canPause = PAUSABLE.includes(batch.status)
    const a = ask && ASK[ask]
    return (
        <div className="vr-sec" role="group" aria-label="Manage this batch">
            <Err>{err}</Err>
            {a ? (
                <div className="vr-sec" role="alertdialog" aria-labelledby="ask-t" aria-describedby="ask-d"><div><h2 id="ask-t">{a[0]}</h2><p className="vr-sub" id="ask-d">{a[1]}</p></div><div className="vr-bar"><Btn auto onClick={() => run(ask)} busy={act.isPending}>{a[2]}</Btn><Btn auto line onClick={() => setAsk(null)} disabled={act.isPending}>Keep going</Btn></div></div>
            ) : (
                <div className="vr-bar">
                    {batch.status === 'waiting_funds' && <Btn auto onClick={() => setTopup(1)}>Add money</Btn>}
                    {batch.status === 'waiting_profile' && <Btn auto to="/apply/setup">Finish your answers</Btn>}
                    {batch.status === 'paused' && <Btn auto onClick={() => run('resume')} busy={act.isPending}>Resume</Btn>}
                    {state?.can_restart && <Btn auto onClick={() => run('restart')} busy={act.isPending}>Restart this batch</Btn>}
                    {canPause && <Btn auto line onClick={() => setAsk('pause')}>Pause</Btn>}
                    {(canPause || batch.status === 'paused') && batch.rate_paise != null && <button type="button" className="vr-link is-quiet" onClick={() => setAsk('cancel')}>Stop batch</button>}
                </div>
            )}
            <WalletTopUp key={topup} open={!!topup} wallet={wallet.data} shortfallPaise={topup} onClose={() => setTopup(0)} />
        </div>
    )
}

export default function BatchPage() {
    const { id } = useParams()
    const q = useBatch(id)
    const wrap = (c, mid) => <FlowPage mid={mid}>{c}</FlowPage>
    if (q.isError && !q.data) return wrap(q.error?.status === 404 ? <Empty title="Batch not found" action={<Btn to="/apply" line>Go to Home</Btn>} /> : <Failed err={q.error} onRetry={q.refetch} />)
    if (!q.data) return wrap(<Skeleton rows={6} />)
    const { batch: b, counts, live, state } = q.data
    const n = batchNumbers(b, counts)
    const { at, steps } = searchSteps(b, counts)
    const mid = `Batch of ${num(n.total)}`
    const looking = at < 3 && ['paid', 'shortlisting', 'review', 'running'].includes(b.status)
    if (looking) {
        return (
            <FlowPage mid={mid} foot={<Btn to="/apply">Go to Home</Btn>}>
                <div className="vr-head"><Heading focusKey="look">Finding your jobs</Heading><p className="vr-sub">You can close this page. We carry on without you.</p></div>
                <ol className="vr-steps" aria-live="polite">
                    {steps.map((s, i) => (
                        <li key={s.t} className={i < at ? 'is-done' : i === at ? 'is-now' : undefined} aria-current={i === at ? 'step' : undefined}>
                            <span className="vr-mark" aria-hidden="true">{i < at && <Check size={12} strokeWidth={3} />}</span>
                            <span><strong>{s.t}<span className="sys-sr">{i < at ? ', done' : i === at ? ', in progress' : ''}</span></strong>{s.sub && <span className="vr-small">{s.sub}</span>}</span>
                        </li>
                    ))}
                </ol>
                {titlesOf(b).length > 0 && <section className="vr-sec"><h2>Titles in this batch</h2><Tags list={titlesOf(b)} /></section>}
                <Actions batch={b} state={state} />
            </FlowPage>
        )
    }
    const tasks = tasksToShow(q.data.tasks)
    const over = !ACTIVE_BATCH.includes(b.status)
    const why = live?.message || state?.why
    return (
        <FlowPage mid={mid} plain>
            <section className="vr-card">
                <div className="vr-card-b">
                    <div className="vr-sec-h" style={{ alignItems: 'flex-start' }}>
                        <div className="vr-head"><Heading focusKey="run">{num(n.applied)} of {num(n.total)} applied</Heading><p className="vr-sub">Started {dayLabel(b.created_at).replace(/^(Today|Yesterday)$/, (d) => d.toLowerCase())}</p></div>
                        <Pill tone={over || b.status === 'paused' ? undefined : /^waiting_(funds|profile)$/.test(b.status) ? 'warm' : 'pop'}>{state?.label || (over ? 'Finished' : 'Running')}</Pill>
                    </div>
                    <Meter {...n} />
                    {why && <p className="vr-sub">{why}</p>}
                    <Actions batch={b} state={state} />
                </div>
            </section>
            <Card flush title="Applications" action={n.applied > 0 && <Link className="vr-link" to={`/autoapply/batches/${b.id}/answers`} state={{ from: 'apply' }}>Your answers</Link>}>{tasks.length ? <TaskRows tasks={tasks} /> : <div className="vr-card-b"><p className="vr-sub">None yet.</p></div>}</Card>
            {titlesOf(b).length > 0 && <Card title="Titles in this batch"><Tags list={titlesOf(b)} /></Card>}
        </FlowPage>
    )
}

const titlesOf = (b) => (Array.isArray(b.titles) ? b.titles : []).map((x) => (typeof x === 'string' ? x : x.t)).filter(Boolean)
const Tags = ({ list }) => <div className="vr-chips" style={{ gap: 6 }}>{list.map((t) => <span key={t} className="vr-tag">{t}</span>)}</div>
