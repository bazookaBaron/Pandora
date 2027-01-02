// Mail that companies sent to the person's apply address. Kinds, list and mail side by side on wide screens; one at a time on a phone.
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAutoApplyMe, useInbox, useInboxCompanies, useInboxUnread, useInterviews, useMarkAllRead } from '../../lib/useAutoApply'
import { buildItems, fmtCountdown, fmtRelative, fmtWhen, GROUPS, groupItems } from '../../pages/autoapply/inboxItems'
import { Icon, Layer, Page, State } from '../kit'
import { useMedia } from './autoapply/bits'
import { day, time } from './autoapply/data'
import Mail, { copy } from './autoapply/Mail'
import { Alerts, Failed, Forward, Head, Rows } from './autoapply/parts'
import './AutoApply.css'

// what each kind asks the server for
const VIEWS = [
    ['all', 'All mail', { tab: 'all' }], ['interview', 'Interviews', { kind: 'interview' }], ['assessment', 'Tests', { kind: 'assessment' }], ['offer', 'Offers', { kind: 'offer' }],
    ['action', 'Action needed', { kind: 'action' }], ['rejected', 'Rejected', { category: 'rejected' }], ['received', 'Applied', { category: 'received' }], ['other', 'Other', { category: 'other' }],
]
const OLD = { important: { tab: 'important' }, codes: { tab: 'codes' } } // old links: ?view=important
const DATED = ['interview', 'assessment', 'offer']
const NONE = {
    interview: ['No interview invites yet', 'Invites with a time, a calendar file or a link to pick a slot show up here.'],
    assessment: ['No tests yet', 'Online tests (HackerRank, Codility, Mettl and others) show up here.'],
    offer: ['No offers yet', 'Offer letters show up here, with the pay, joining date and reply-by date when the mail says.'],
}
const KIND = { interview: 'Interview', assessment: 'Test', offer: 'Offer', action: 'Action needed', recruiter: 'Recruiter', rejection: 'Rejected' }
const CATEGORY = { important: 'Important', code: 'Code', received: 'Applied', rejected: 'Rejected', other: 'Other' }
const labelOf = (m) => KIND[m.kind] || CATEGORY[m.category] || 'Other'
const urgent = (m) => ['interview', 'assessment', 'offer', 'action'].includes(m.kind) || !!(m.urgent || m.action_needed || m.action_required)
const unreadOf = (m) => ['important', 'rejected'].includes(m.category) && !m.read_at
const ago = (iso) => { const d = day(iso); return d === 'Today' ? time(iso) : d }

function Row({ m, on, onOpen }) {
    const from = m.company || m.from_name || m.sender
    const fresh = unreadOf(m)
    return (
        <li><button type="button" className={`au-mrow${fresh ? ' is-new' : ''}`} aria-current={on || undefined} onClick={onOpen}>
            <b>{fresh && <span className="vh">Unread. </span>}{from}</b><time className="num" dateTime={m.received_at}>{ago(m.received_at)}</time>
            <span>{m.subject || '(no subject)'}</span>{urgent(m) && <em>{labelOf(m)}</em>}
        </button></li>
    )
}

/** An interview, test or offer: its date first, then what to do. */
function Dated({ it, now, on, onOpen }) {
    const past = it.group === 'past'
    const iso = it.when || it.due
    const at = it.when ? `${fmtWhen(it.when, { now })}${it.tzAssumed ? ' (India time?)' : ''}` : it.due ? `${it.kind === 'offer' ? 'Reply by' : 'Due'} ${fmtWhen(it.due, { time: it.kind === 'assessment' && it.dueHasTime, now })}` : ''
    const left = past || !iso ? '' : it.when ? fmtRelative(it.when, now) : fmtCountdown(it.due, now)
    const soon = !past && it.due && Date.parse(it.due) - now < 864e5
    return (
        <li className={`au-drow${past ? ' is-past' : ''}`}>
            <span className="au-cal" aria-hidden="true">{iso ? <><b>{new Date(iso).getDate()}</b>{new Date(iso).toLocaleString('en-IN', { month: 'short' })}</> : <Icon name="clock" />}</span>
            <div>
                <button type="button" aria-current={on || undefined} onClick={onOpen}><b>{it.company || 'Unknown company'}</b>{it.role && <span>{it.role}</span>}</button>
                {at && <p>{at}{left && <em className={soon ? 'is-soon' : ''}>{left}</em>}</p>}
                {[...it.facts, it.location].some(Boolean) && <p className="au-sub">{[...it.facts, it.location].filter(Boolean).join(', ')}</p>}
                {it.hint && <p className="au-sub">{it.hint}</p>}
                {!past && (it.action || it.action2) && <p className="au-opts">{[it.action, it.action2].filter(Boolean).map((a) => <a key={a.label} className="au-btn" href={a.href} title={a.href} target="_blank" rel="noopener noreferrer nofollow">{a.label}</a>)}</p>}
            </div>
        </li>
    )
}

export default function Inbox() {
    const me = useAutoApplyMe().data
    const [params, setParams] = useSearchParams()
    const raw = params.get('f') || params.get('view')
    const known = VIEWS.find(([v]) => v === raw)
    const view = known || OLD[raw] ? raw : 'all'
    const id = /^\d{1,18}$/.test(params.get('mail') || '') ? params.get('mail') : null
    const [text, setText] = useState('')
    const [term, setTerm] = useState('')
    const [company, setCompany] = useState('')
    const [fresh, setFresh] = useState(false)
    const [now] = useState(() => Date.now())
    const wide = useMedia('(min-width: 1000px)')
    const pane = useRef(null)
    const q = useInbox({ ...(known ? known[2] : OLD[view] || VIEWS[0][2]), q: term, company, unread: fresh })
    const unread = useInboxUnread().data?.count || 0
    const companies = useInboxCompanies().data?.companies || []
    const interviews = useInterviews().data?.interviews || []
    const mark = useMarkAllRead()
    const mails = (q.data?.pages || []).flatMap((p) => p.mails || [])
    const filtered = !!(term || company || fresh)
    useEffect(() => { const t = setTimeout(() => setTerm(text.trim()), 300); return () => clearTimeout(t) }, [text])
    useEffect(() => { if (wide && id) pane.current?.scrollTo(0, 0) }, [wide, id])
    const set = (k, v) => {
        const next = new URLSearchParams(params)
        next.delete('view')
        if (k === 'f') next.delete('mail')
        if (v) next.set(k, v); else next.delete(k)
        setParams(next, { replace: k === 'f' || (wide && !!id) })
    }
    const open = (m) => set('mail', String(m))
    const clear = () => { setText(''); setTerm(''); setCompany(''); setFresh(false) }
    const pick = (v) => set('f', v === 'all' ? null : v)
    const address = me?.email?.address

    const list = () => {
        if (!q.data) return q.error ? <Failed title="Your mail did not load" error={q.error} onRetry={q.refetch} /> : <Rows n={7} h={48} />
        if (!mails.length) {
            if (filtered) return <p className="au-zero">No mail matches. <button type="button" className="au-link" onClick={clear}>Clear search and filters</button></p>
            const [t, why] = NONE[view] || (view === 'all' ? ['No mail yet', 'Replies, tests and interview invites land here.'] : ['Nothing here', 'No mail of this kind yet.'])
            return <State title={t}>{why}</State>
        }
        if (DATED.includes(view) && !filtered) {
            const groups = groupItems(buildItems(view, mails, interviews, now))
            return GROUPS.filter((g) => groups[g.id].length).map((g) => <section key={g.id} className="au-dates"><h2>{g.title}</h2><ul>{groups[g.id].map((it) => <Dated key={it.id} it={it} now={now} on={id === String(it.mailId)} onOpen={() => open(it.mailId)} />)}</ul></section>)
        }
        return <ul aria-label="Mail">{mails.map((m) => <Row key={m.id} m={m} on={id === String(m.id)} onOpen={() => open(m.id)} />)}</ul>
    }
    return (
        <Page name="auto" title="Inbox">
            <div className="au-w">
                <Head title="Inbox">{unread > 0 && <button type="button" className="au-btn" disabled={mark.isPending} onClick={() => mark.mutate()}>{mark.isPending ? 'Marking' : `Mark ${unread} as read`}</button>}</Head>
                {me && <Forward me={me} />}
                <div className="au-box">
                    <nav className="au-rail" aria-label="Kind of mail">
                        <ul>{VIEWS.map(([v, t]) => <li key={v}><button type="button" aria-current={v === view || undefined} onClick={() => pick(v)}>{t}</button></li>)}</ul>
                        {address && <div className="au-addr"><small>Companies write to</small><p>{address}</p><button type="button" className="au-link" onClick={() => copy(address, 'Address copied')}>Copy address</button></div>}
                        <Alerts as="div" />
                    </nav>
                    <div className="au-mlist">
                        <div className="au-mbar">
                            <label className="au-kind"><span className="vh">Kind of mail</span><select value={known ? view : 'all'} onChange={(e) => pick(e.target.value)}>{VIEWS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
                            <label><span className="vh">Company</span><select value={company} onChange={(e) => setCompany(e.target.value)}><option value="">All companies</option>{companies.map((c) => <option key={c}>{c}</option>)}</select></label>
                            <label className="au-find"><Icon name="search" /><span className="vh">Search mail</span><input type="search" placeholder="Search mail" value={text} onChange={(e) => setText(e.target.value)} /></label>
                            <label className="au-onlynew"><input type="checkbox" checked={fresh} onChange={(e) => setFresh(e.target.checked)} />Unread</label>
                        </div>
                        {list()}
                        {q.hasNextPage && <button type="button" className="au-btn au-more" disabled={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>{q.isFetchingNextPage ? 'Loading' : 'Load older mail'}</button>}
                    </div>
                    {wide && <div className="au-read" ref={pane}>{id ? <Mail key={id} id={id} /> : mails.length > 0 && <p className="au-sub">Choose a mail to read it here.</p>}</div>}
                </div>
                <p className="au-sub au-boxend"><Link className="au-link" to="/profile">Alerts and forwarding are also on your profile</Link></p>
            </div>
            {!wide && id && <Layer label="Mail" className="au-full" onClose={() => set('mail', null)}><header><button type="button" className="au-btn" data-close=""><Icon name="left" />Inbox</button></header><Mail key={id} id={id} /></Layer>}
        </Page>
    )
}
