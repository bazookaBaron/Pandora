import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { MessageSquareText, Search } from 'lucide-react'
import { useBatch, useBatches, useInbox, useNeedsYouForm } from '../../lib/useAutoApply'
import { num } from '../autoapply/ui'
import { Btn, Card, Chevron, Empty, Failed, SearchBox, Skeleton, Tile, plural } from './kit'
import { dayLabel } from './data'
import { TaskRows, tasksToShow, whenOf } from './TaskRows'
import { OtherSteps } from './NeedsPage'
import { Page } from './Shell'

const RECENT = 4
/** The newest batches, each from the shared batch cache. A fixed number, so the hooks are too. */
function useRecentTasks(batches) {
    const ids = Array.from({ length: RECENT }, (_, i) => batches?.[i]?.id || null)
    const qs = [useBatch(ids[0]), useBatch(ids[1]), useBatch(ids[2]), useBatch(ids[3])]
    const used = qs.filter((_, i) => ids[i])
    return {
        tasks: tasksToShow(used.flatMap((q) => q.data?.tasks || [])),
        loading: used.some((q) => !q.data && !q.isError),
        error: used.find((q) => q.isError && !q.data)?.error || null,
        retry: () => used.forEach((q) => { if (q.isError) void q.refetch() }),
    }
}
const byDay = (list, when) => {
    const out = []
    for (const x of list) { const d = dayLabel(when(x)); if (out.at(-1)?.day !== d) out.push({ day: d, list: [] }); out.at(-1).list.push(x) }
    return out
}

export default function ApplicationsPage() {
    const [params, setParams] = useSearchParams()
    const f = ['needs', 'replies'].includes(params.get('f')) ? params.get('f') : 'all'
    const [find, setFind] = useState(null)
    const batches = useBatches()
    const list = batches.data?.batches
    const t = useRecentTasks(list)
    const form = useNeedsYouForm()
    const mails = useInbox({ tab: 'important', limit: 30 })
    const replies = (mails.data?.pages || []).flatMap((p) => p.mails || [])
    const needs = t.tasks.filter((x) => x.status === 'needs_you')
    const term = (find || '').trim().toLowerCase()
    const match = (x) => !term || `${x.title || x.subject} ${x.company || x.from_name || ''}`.toLowerCase().includes(term)
    const loading = !list || t.loading
    const tabs = [['all', 'All', loading ? null : t.tasks.length], ['needs', 'Needs you', loading ? null : needs.length], ['replies', 'Replies', mails.data ? replies.length : null]]
    const rows = (f === 'needs' ? needs : t.tasks).filter(match)
    const questions = form.data?.fields?.length || 0

    let body
    if (f === 'replies') {
        const shown = replies.filter(match)
        body = mails.isError && !mails.data ? <Failed err={mails.error} onRetry={mails.refetch} /> : !mails.data ? <Skeleton rows={5} h={64} />
            : !shown.length ? <Empty title={term ? 'Nothing found' : 'No replies yet'}>{term ? 'Try another company or job title.' : 'Emails from companies about your applications appear here.'}</Empty>
                : byDay(shown, (m) => m.received_at).map((g) => (
                    <Card flush key={g.day} title={g.day} action={<span className="vr-count">{g.list.length}</span>}>
                        <ul className="vr-list">{g.list.map((m) => <li key={m.id}><Link className="vr-row" to={`/autoapply/inbox?mail=${m.id}`}><Tile name={m.company || m.from_name || m.sender} tone="quiet" /><span className="vr-row-t"><strong>{m.subject || 'No subject'}</strong><small>{m.company || m.from_name || m.sender}</small></span><Chevron /></Link></li>)}</ul>
                    </Card>
                ))
    } else if (batches.isError && !list) body = <Failed err={batches.error} onRetry={batches.refetch} />
    else if (loading) body = <Skeleton rows={6} h={64} />
    else if (t.error && !t.tasks.length) body = <Failed err={t.error} onRetry={t.retry} />
    else {
        body = (
            <>
                {f === 'needs' && questions > 0 && <Link className="vr-need" to="/apply/needs"><Tile icon={MessageSquareText} tone="warm" /><span className="vr-row-t"><strong>Answer {plural(questions, 'question')}</strong><small>Then we carry on with these applications</small></span><Chevron /></Link>}
                {f === 'needs' && <OtherSteps data={form.data} />}
                {rows.length ? byDay(rows, whenOf).map((g) => <Card flush key={g.day} title={g.day} action={<span className="vr-count">{g.list.length}</span>}><TaskRows tasks={g.list} /></Card>)
                    : term ? <Empty title="Nothing found">Try another company or job title.</Empty>
                        : f === 'needs' ? (!questions && <Empty title="Nothing needs you">When a job form asks something we do not know, it appears here.</Empty>)
                            : <Empty title="No applications yet" action={!list.length && <Btn to="/apply/new">Start applying</Btn>}>{list.length ? 'Your batch is still looking for jobs.' : 'Every job we apply to appears here.'}</Empty>}
                {f === 'all' && list.length > RECENT && <p className="vr-small">From your last {RECENT} batches. <Link to="/autoapply">Older batches</Link></p>}
            </>
        )
    }
    return (
        <Page title="Applications" right={<button type="button" className="vr-tbtn is-end" aria-label="Search applications" aria-expanded={find !== null} onClick={() => setFind(find === null ? '' : null)}><Search size={20} aria-hidden="true" /></button>}>
            <h1 className="vr-only-web">Applications</h1>
            <div className="vr-bar">
                <div className="vr-seg" role="group" aria-label="Show">
                    {tabs.map(([id, label, n]) => <button key={id} type="button" className={f === id ? 'is-on' : undefined} aria-pressed={f === id} onClick={() => setParams(id === 'all' ? {} : { f: id }, { replace: true })}>{label}{n != null && <span className="vr-count">{num(n)}</span>}</button>)}
                </div>
                <SearchBox id="app-q" shut={find === null} label="Search by company or job title" placeholder="Company or job title" value={find || ''} onChange={setFind} />
            </div>
            {body}
        </Page>
    )
}
