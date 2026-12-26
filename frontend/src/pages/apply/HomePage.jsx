import { Link } from 'react-router-dom'
import { Check } from 'lucide-react'
import { ACTIVE_BATCH, num, rupees } from '../autoapply/ui'
import { useMediaQuery } from '../../lib/useMediaQuery'
import { useBatch, useBatches, useNeedsYouForm } from '../../lib/useAutoApply'
import { useFieldQuestions } from '../../lib/allRoles'
import { Btn, Chevron, Failed, Heading, Skeleton, Squares, plural } from './kit'
import { COUNTRY, batchNumbers, dayLabel, ratePaise, useJobCount, useReady, useWallet } from './data'
import { TaskRows, tasksToShow } from './TaskRows'
import NeedsCard from './NeedsCard'
import { Page } from './Shell'

export const batchName = (b) => {
    const t = (Array.isArray(b?.titles) ? b.titles : []).map((x) => (typeof x === 'string' ? x : x.t)).filter(Boolean)
    return t.length ? (t.length > 1 ? `${t[0]} and ${plural(t.length - 1, 'more title')}` : t[0]) : 'Your saved roles'
}
const started = (b) => { const d = dayLabel(b.created_at); return /day$/.test(d) ? `started ${d.toLowerCase()}` : `started ${d}` }

export default function HomePage({ state }) {
    const q = useBatches()
    if (q.isError && !q.data) return <Page><h1 className="sys-sr">Home</h1><Failed err={q.error} onRetry={q.refetch} /></Page>
    if (!q.data) return <Page><h1 className="sys-sr">Home</h1><Skeleton rows={6} /></Page>
    const batches = q.data.batches || []
    const running = batches.filter((b) => ACTIVE_BATCH.includes(b.status))
    const main = running[0] || batches[0]
    return main ? <ActiveHome main={main} others={running.slice(1)} running={running.length > 0} /> : <NewHome row={state.row} />
}

function WalletBox() {
    const w = useWallet()
    const rate = ratePaise({ wallet: w.data })
    if (!w.data) return null
    const n = rate ? Math.floor(w.data.balance_paise / rate) : null
    return (
        <section className="vr-sec">
            <h2>Wallet</h2>
            <p className="vr-sub">{rupees(w.data.balance_paise)}{n ? `, enough for ${plural(n, 'application')}.` : '. Add money before your next application.'}</p>
            <Btn line to="/apply/wallet">Add money</Btn>
        </section>
    )
}

function ActiveHome({ main, others, running }) {
    const wide = useMediaQuery('(min-width: 1000px)')
    const q = useBatch(main.id)
    const form = useNeedsYouForm()
    const { startPath } = useReady()
    const b = q.data?.batch || main
    const n = batchNumbers(b, q.data?.counts)
    const fields = form.data?.fields || []
    const steps = fields.length + (form.data?.sites?.length || 0) + (form.data?.unconfirmed?.length || 0) + (form.data?.profile ? 1 : 0)
    const latest = tasksToShow(q.data?.tasks).slice(0, 5)
    const need = steps > 0 && (
        <Link className="vr-need" to={fields.length ? '/apply/needs' : '/autoapply/needs-you'}>
            <span className="vr-row-t"><strong>{fields.length ? plural(fields.length, 'question') + ' from job forms' : plural(steps, 'step') + ' for you'}</strong><small>Those applications wait for your answer</small></span><Chevron />
        </Link>
    )
    return (
        <Page foot={!running && <Btn to={startPath}>Start another batch</Btn>}>
            <div className="vr-cols is-two">
                <div>
                    <section className="vr-sec" style={{ gap: 16 }}>
                        <div className="vr-sec-h">
                            <div className="vr-head"><Heading focusKey={b.id}>{num(n.applied)} of {num(n.total)} applied</Heading><p className="vr-sub">{batchName(b)}, {started(b)}</p></div>
                            <Link className="vr-link" to={`/apply/batch/${b.id}`}>Details</Link>
                        </div>
                        {q.data ? <Squares {...n} /> : q.isError ? <Failed err={q.error} onRetry={q.refetch} /> : <Skeleton rows={2} />}
                    </section>
                    {!wide && need}
                    <section className="vr-sec">
                        <div className="vr-sec-h"><h2>Latest</h2><Link className="vr-link" to="/apply/applications">All applications</Link></div>
                        {latest.length ? <TaskRows tasks={latest} /> : <p className="vr-sub">{running ? 'The first applications appear here when they start.' : 'No applications in this batch.'}</p>}
                    </section>
                    {others.length > 0 && (
                        <section className="vr-sec"><h2>Also running</h2>
                            <ul className="vr-list">{others.map((o) => { const c = batchNumbers(o); return <li key={o.id}><Link className="vr-row" to={`/apply/batch/${o.id}`}><span className="vr-row-t"><strong>{batchName(o)}</strong><small>{started(o)}</small></span><span className="vr-row-e">{c.applied} of {c.total}</span><Chevron /></Link></li> })}</ul>
                        </section>
                    )}
                </div>
                {wide && (
                    <div>
                        {fields[0] ? (
                            <section className="vr-panel" aria-label="A question from a job form">
                                <div className="vr-sec-h"><h2>{plural(fields.length, 'question')} from job forms</h2>{fields.length > 1 && <Link className="vr-link" to="/apply/needs">See all</Link>}</div>
                                <NeedsCard key={fields[0].id} field={fields[0]} inline onDone={() => void form.refetch()} />
                            </section>
                        ) : need}
                        <WalletBox />
                    </div>
                )}
            </div>
        </Page>
    )
}

function NewHome({ row }) {
    const jobs = useJobCount(row)
    const { me, missing, startPath, ready } = useReady()
    const extra = useFieldQuestions()
    const open = (extra.data?.questions || []).filter((q) => !extra.data.answers?.[q.key] && !q.showWith).length
    const hasCv = !!me.data?.resume_path
    const left = missing.filter((m) => m.key !== 'resume').length
    const title = jobs.loading ? 'Looking for your jobs' : jobs.total === null ? 'Ready when you are' : jobs.total === 0 ? 'No matching jobs right now'
        : `${jobs.atLeast ? 'At least ' : ''}${num(jobs.total)} ${jobs.total === 1 ? 'job matches' : 'jobs match'} you today`
    return (
        <Page foot={<Btn to={startPath}>Start applying</Btn>}>
            <div className="vr-cols is-two">
                <div>
                    <section className="vr-sec" style={{ gap: 14 }}>
                        <div className="vr-head" aria-live="polite">
                            <Heading focusKey="new">{title}</Heading>
                            <p className="vr-sub">{jobs.total === null && !jobs.loading ? 'We could not count your jobs just now. We search again when you start.' : `In ${row.cities?.length ? row.cities.join(', ') : COUNTRY[row.country]}${row.remote ? ' or remote' : ''}`}</p>
                        </div>
                        <ul className="vr-list has-top">
                            {row.roles.map((r) => { const c = jobs.byRole.find((x) => x.role === r); return <li key={r} className="vr-row"><span className="vr-row-t">{r}</span><span className="vr-row-e">{jobs.loading ? <span className="vr-sk" style={{ width: 28, height: 14 }} /> : c?.n != null ? num(c.n) : ''}</span></li> })}
                        </ul>
                        <Link className="vr-link" to="/welcome/3?edit=1">Change roles</Link>
                    </section>
                </div>
                <div>
                    <section className="vr-sec">
                        <h2>Before your first batch</h2>
                        {me.isError ? <Failed err={me.error} onRetry={me.refetch} /> : !me.data ? <Skeleton rows={2} /> : (
                            <ul className="vr-list">
                                <li>{hasCv ? <div className="vr-row"><span className="vr-row-t">Resume added</span><Check size={18} aria-label="Done" /></div>
                                    : <Link className="vr-row" to="/apply/me#resume"><span className="vr-row-t">Add your resume<small>PDF or DOCX</small></span><Chevron /></Link>}</li>
                                <li>{ready ? <div className="vr-row"><span className="vr-row-t">Common questions answered</span><Check size={18} aria-label="Done" /></div>
                                    : <Link className="vr-row" to="/apply/setup"><span className="vr-row-t">Answer the common questions<small>{left > 0 ? `${left} left. ` : ''}Notice period, salary, work permit</small></span><Chevron /></Link>}</li>
                                {ready && open > 0 && <li><Link className="vr-row" to="/apply/questions"><span className="vr-row-t">Questions for your field<small>{open} left, all optional</small></span><Chevron /></Link></li>}
                            </ul>
                        )}
                    </section>
                </div>
            </div>
        </Page>
    )
}
