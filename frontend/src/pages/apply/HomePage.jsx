import { Link } from 'react-router-dom'
import { Check, CircleHelp, FileText, ListChecks, MessageSquareText, Wallet } from 'lucide-react'
import { ACTIVE_BATCH, num, rupees } from '../autoapply/ui'
import { useMediaQuery } from '../../lib/useMediaQuery'
import { useBatch, useBatches, useNeedsYouForm } from '../../lib/useAutoApply'
import { useFieldQuestions } from '../../lib/allRoles'
import { Btn, Card, Chevron, Failed, Heading, Meter, Pill, Skeleton, Tile, plural } from './kit'
import { COUNTRY, ageLabel, batchNumbers, dayLabel, ratePaise, sameRate, useJobCount, useReady, useWallet } from './data'
import { TaskRows, tasksToShow } from './TaskRows'
import NeedsCard from './NeedsCard'
import ForwardCard from './ForwardCard'
import { MARKET_ENABLED } from '../../lib/marketFlag'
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
    return main ? <ActiveHome main={main} others={running.slice(1)} running={running.length > 0} row={state.row} /> : <NewHome row={state.row} />
}

function WalletBox() {
    const w = useWallet()
    const rate = ratePaise({ wallet: w.data })
    if (!w.data) return null
    const n = rate ? Math.floor(w.data.balance_paise / rate) : null
    return (
        <Card title="Wallet" action={<Link className="vr-link" to="/apply/wallet">{n ? 'Open' : 'Add money'}</Link>}>
            <div className="vr-who"><Tile icon={Wallet} /><span><b className="vr-num">{rupees(w.data.balance_paise)}</b><p className="vr-small">{n ? `Enough for ${plural(n, 'application')}` : 'Add money before your next application'}</p></span></div>
        </Card>
    )
}

function RolesBox({ row, jobs }) {
    return (
        <Card flush title="Your roles" action={<Link className="vr-link" to="/welcome/3?edit=1">Change</Link>} foot={MARKET_ENABLED && <Link className="vr-link" to="/apply/market">See job market trends</Link>}>
            <ul className="vr-list">
                {row.roles.map((r) => { const c = jobs?.byRole.find((x) => x.role === r); return <li key={r} className="vr-row"><span className="vr-row-t">{r}</span>{jobs && <span className="vr-row-e">{jobs.loading ? <span className="vr-sk" style={{ width: 28, height: 12 }} /> : c?.n != null ? plural(c.n, 'job') : ''}</span>}</li> })}
            </ul>
        </Card>
    )
}

const status = (b, label) => {
    if (b.status === 'paused') return <Pill>Paused</Pill>
    if (/^waiting_(funds|profile)$/.test(b.status)) return <Pill tone="warm">{label || 'Needs you'}</Pill>
    return ACTIVE_BATCH.includes(b.status) ? <Pill tone="pop">Running</Pill> : <Pill>{label || 'Finished'}</Pill>
}

function ActiveHome({ main, others, running, row }) {
    const wide = useMediaQuery('(min-width: 900px)')
    const q = useBatch(main.id)
    const form = useNeedsYouForm()
    const { startPath } = useReady()
    const b = q.data?.batch || main
    const n = batchNumbers(b, q.data?.counts)
    const fields = form.data?.fields || []
    const steps = fields.length + (form.data?.sites?.length || 0) + (form.data?.unconfirmed?.length || 0) + (form.data?.profile ? 1 : 0)
    const latest = tasksToShow(q.data?.tasks).slice(0, 6)
    const need = steps > 0 && (
        <Link className="vr-need" to={fields.length ? '/apply/needs' : '/autoapply/needs-you'}>
            <Tile icon={MessageSquareText} tone="warm" />
            <span className="vr-row-t"><strong>{fields.length ? plural(fields.length, 'question') + ' from job forms' : plural(steps, 'step') + ' for you'}</strong><small>Those applications wait for your answer</small></span><Chevron />
        </Link>
    )
    return (
        <Page>
            <div className="vr-cols is-two">
                <div>
                    <ForwardCard />
                    <section className="vr-card">
                        <div className="vr-card-b">
                            <div className="vr-sec-h" style={{ alignItems: 'flex-start' }}>
                                <div className="vr-head"><Heading focusKey={b.id}>{num(n.applied)} of {num(n.total)} applied</Heading><p className="vr-sub">{batchName(b)}, {started(b)}</p></div>
                                {status(b, q.data?.state?.label)}
                            </div>
                            {q.data ? <Meter {...n} /> : q.isError ? <Failed err={q.error} onRetry={q.refetch} /> : <Skeleton rows={2} h={24} />}
                        </div>
                        <div className="vr-card-f">
                            {!running && <Btn auto to={startPath}>Apply to more jobs</Btn>}
                            <Btn auto line to={`/apply/batch/${b.id}`}>Details</Btn>
                        </div>
                    </section>
                    {!wide && need}
                    <Card flush title="Latest" action={<Link className="vr-link" to="/apply/applications">See all</Link>}>
                        {latest.length ? <TaskRows tasks={latest} /> : <div className="vr-card-b"><p className="vr-sub">{running ? 'The first applications appear here when they start.' : 'No applications here.'}</p></div>}
                    </Card>
                    {others.length > 0 && (
                        <Card flush title="Also running">
                            <ul className="vr-list">{others.map((o) => { const c = batchNumbers(o); return <li key={o.id}><Link className="vr-row" to={`/apply/batch/${o.id}`}><span className="vr-row-t"><strong>{batchName(o)}</strong><small>{started(o)}</small></span><span className="vr-row-e">{c.applied} of {c.total}</span><Chevron /></Link></li> })}</ul>
                        </Card>
                    )}
                </div>
                <div>
                    {wide && (fields[0] ? (
                        <Card tone="warm" title={`${plural(fields.length, 'question')} from job forms`} action={fields.length > 1 && <Link className="vr-link" to="/apply/needs">See all</Link>}>
                            <NeedsCard key={fields[0].id} field={fields[0]} inline onDone={() => void form.refetch()} />
                        </Card>
                    ) : need)}
                    <WalletBox />
                    <RolesBox row={row} />
                </div>
            </div>
        </Page>
    )
}

function Todo({ done, icon, title, sub, to }) {
    const text = <span className="vr-row-t"><strong>{title}</strong><small>{sub}</small></span>
    return <li>{done ? <div className="vr-row"><Tile icon={Check} tone="green" />{text}<span className="sys-sr">Done</span></div> : <Link className="vr-row" to={to}><Tile icon={icon} />{text}<Chevron /></Link>}</li>
}

function NewHome({ row }) {
    const jobs = useJobCount(row)
    const { me, missing, startPath, ready } = useReady()
    const wallet = useWallet()
    const extra = useFieldQuestions()
    const open = (extra.data?.questions || []).filter((q) => !extra.data.answers?.[q.key] && !q.showWith).length
    const hasCv = !!me.data?.resume_path
    const left = missing.filter((m) => m.key !== 'resume').length
    const src = { me: me.data, wallet: wallet.data }
    const paise = ratePaise(src)
    const known = jobs.total !== null
    const title = jobs.loading ? 'Looking for your jobs' : !known ? 'Your profile is saved' : jobs.total === 0 ? 'No matching jobs right now'
        : `${jobs.atLeast ? 'At least ' : ''}${num(jobs.total)} ${jobs.total === 1 ? 'job matches' : 'jobs match'} you today`
    const place = `Your roles and close titles, in all of ${COUNTRY[row.country] || 'your country'}.${row.cities?.length ? ` ${row.cities.join(', ')} first.` : ''}`
    const done = (hasCv ? 1 : 0) + (ready ? 1 : 0)
    return (
        <Page>
            <div className="vr-cols is-two">
                <div>
                    <ForwardCard />
                    <Card tone="pop" label="Matching jobs">
                        <div className="vr-head" aria-live="polite">
                            <Heading focusKey="new">{title}</Heading>
                            <p className="vr-sub">{jobs.loading ? place : !known ? 'We could not count your jobs just now. We search again when you start.' : jobs.total === 0 ? <>New jobs are added every day. Another role or place finds more. <Link to="/welcome/3?edit=1">Change your roles</Link></> : place}</p>
                        </div>
                        <Btn to={startPath}>{ready || !me.data ? 'Start applying' : 'Set up Auto Apply'}</Btn>
                        <p className="vr-small">{paise ? `${sameRate(src) ? '' : 'Up to '}${rupees(paise)} per application, charged` : 'You pay'} only after we submit it.</p>
                    </Card>
                    <Card flush title="Before you start" action={me.data && <span className="vr-count">{done} of 2 done</span>}>
                        {me.isError && !me.data ? <Failed err={me.error} onRetry={me.refetch} /> : !me.data ? <div className="vr-card-b"><Skeleton rows={2} /></div> : (
                            <ul className="vr-list">
                                <Todo done={hasCv} icon={FileText} title={hasCv ? 'Resume added' : 'Add your resume'} sub={hasCv ? 'We fill the forms from it' : 'PDF or DOCX, up to 5 MB'} to="/apply/me#resume" />
                                <Todo done={ready} icon={ListChecks} title={ready ? 'Common questions answered' : 'Answer the common questions'} sub={`${!ready && left > 0 ? `${left} left. ` : ''}Notice period, salary, work permit`} to="/apply/setup" />
                                {ready && open > 0 && <Todo icon={CircleHelp} title="Questions for your roles" sub={`${open} left, all optional`} to="/apply/questions" />}
                            </ul>
                        )}
                    </Card>
                </div>
                <div>
                    <RolesBox row={row} jobs={jobs} />
                    {jobs.sample.length > 0 && (
                        <Card flush title="Some of these jobs">
                            <ul className="vr-list">
                                {jobs.sample.slice(0, 4).map((j, i) => (
                                    <li key={i} className="vr-row"><Tile name={j.company} tone="quiet" /><span className="vr-row-t"><strong>{j.title}</strong><small>{[j.company, j.location].filter(Boolean).join(', ')}</small></span>{j.posted_at && <span className="vr-row-e">{ageLabel(j.posted_at)}</span>}</li>
                                ))}
                            </ul>
                        </Card>
                    )}
                </div>
            </div>
        </Page>
    )
}
