// One mail from a company: what to do first (interview, test, offer, code), then the mail itself.
import { buildIcs, googleCalendarUrl, icsFileName } from '../../../../lib/autoapply/calendar.js'
import { useInboxMail } from '../../../lib/useAutoApply'
import { fmtCountdown, fmtWhen, MEETING_LABEL, safeHref, TYPE_LABEL } from '../../../pages/autoapply/inboxItems'
import { Icon, toast } from '../../kit'
import { Failed, Rows } from './parts'

const MODE = { video: 'Video call', phone: 'Phone call', onsite: 'In person' }
const OUT = { target: '_blank', rel: 'noopener noreferrer nofollow' }
const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return 'link' } }
const longDate = (iso, clock = true) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', ...(clock ? { hour: 'numeric', minute: '2-digit' } : {}) })
const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'your time' } catch { return 'your time' } }
export const copy = (text, done) => navigator.clipboard.writeText(text).then(() => toast.success(done), () => toast.error('Copying is blocked in this browser.'))

function saveIcs(iv) {
    const text = buildIcs(iv)
    if (!text) return
    const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: icsFileName(iv) })
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
}
const Facts = ({ rows }) => { const on = rows.filter(([, v]) => v); return on.length > 0 && <dl className="au-sum">{on.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> }

function Interview({ iv }) {
    const join = safeHref(iv.meeting_url), pick = safeHref(iv.schedule_url)
    const at = iv.starts_at && !Number.isNaN(Date.parse(iv.starts_at)) ? longDate(iv.starts_at) : null
    const past = at && Date.parse(iv.starts_at) < Date.now()
    const cal = at && !past ? googleCalendarUrl(iv) : null
    return (
        <section className="au-todo" aria-label="Interview">
            <h3>{past ? 'Past interview' : 'Interview'}{iv.role ? `, ${iv.role}` : ''}</h3>
            <p className="au-at">{at ? <><time dateTime={iv.starts_at}>{at}</time> <small>({zone()})</small></> : pick ? 'No time yet: pick a slot' : 'No time yet: reply with your availability'}</p>
            {at && (iv.timezone || iv.time_text) && <p className="au-sub">As written: {iv.time_text || iv.timezone}</p>}
            {at && iv.tz_assumed && <p className="au-sub">The mail did not name a time zone; we read it as India time. Check the mail.</p>}
            <Facts rows={[['Round', [iv.round, TYPE_LABEL[iv.interview_type]].filter(Boolean).join(', ')], ['How', [MODE[iv.mode], iv.duration_min ? `${iv.duration_min} min` : ''].filter(Boolean).join(', ')], ['Where', iv.location]]} />
            <div className="au-opts">
                {join && <a className="au-btn au-pri" href={join} title={join} {...OUT}>Join on {MEETING_LABEL[iv.meeting_provider] || host(join)}</a>}
                {pick && <a className={`au-btn${join ? '' : ' au-pri'}`} href={pick} title={pick} {...OUT}>{at ? 'Reschedule' : 'Pick a time'}</a>}
                {cal && <a className="au-btn" href={cal} target="_blank" rel="noopener noreferrer">Add to Google Calendar</a>}
                {cal && <button type="button" className="au-btn" onClick={() => saveIcs(iv)}>Calendar file (.ics)</button>}
            </div>
        </section>
    )
}

/** What we read from the mail of a test, an offer or a request. */
function Details({ m }) {
    const d = m.details
    if (!d) return null
    const todo = m.kind === 'action' ? safeHref(d.url) : null
    if (todo) return <section className="au-todo"><div className="au-opts"><a className="au-btn au-pri" href={todo} title={todo} {...OUT}>Open {host(todo)}</a></div></section>
    const test = m.kind === 'assessment'
    if (!test && m.kind !== 'offer') return null
    const rows = test ? [['Platform', d.platform], ['Role', d.role], ['Deadline', d.deadline_at && `${fmtWhen(d.deadline_at, { time: !!d.deadline_has_time })}, ${fmtCountdown(d.deadline_at).toLowerCase()}`], ['Duration', d.duration_min && `${d.duration_min} min`]]
        : [['Role', d.role], ['Pay', d.ctc_text], ['Joining', d.joining_date && fmtWhen(`${d.joining_date}T12:00:00`, { time: false })], ['Reply by', d.respond_by && `${fmtWhen(d.respond_by, { time: false })}, ${fmtCountdown(d.respond_by).toLowerCase()}`]]
    const start = test ? safeHref(d.test_url) : null
    if (!start && !rows.some(([, v]) => v)) return null
    return (
        <section className="au-todo" aria-label={test ? 'Test' : 'Offer'}>
            <h3>{test ? 'Test' : 'Offer'}</h3>
            <Facts rows={rows} />
            {start && <div className="au-opts"><a className="au-btn au-pri" href={start} title={start} {...OUT}>Start test</a></div>}
            <p className="au-sub">Read from the mail. Check the mail before you act.</p>
        </section>
    )
}

export default function Mail({ id }) {
    const q = useInboxMail(id)
    const m = q.data?.mail
    if (!m) return q.error ? <Failed title="This mail did not load" error={q.error} onRetry={q.refetch} /> : <Rows n={4} h={18} />
    const links = (m.links || []).map(safeHref).filter(Boolean)
    return (
        <article className="au-msg">
            <h2>{m.subject || '(no subject)'}</h2>
            <p className="au-sub">{m.from_name ? `${m.from_name} <${m.sender}>` : m.sender}<br /><time dateTime={m.received_at}>{longDate(m.received_at)}</time></p>
            {q.data.interview && <Interview iv={q.data.interview} />}
            <Details m={m} />
            {m.codes?.length > 0 && <p className="au-codes">{m.codes.map((c) => <button key={c} type="button" className="au-btn" aria-label={`Copy code ${c}`} onClick={() => copy(c, 'Code copied')}><b className="num">{c}</b><Icon name="copy" /></button>)}</p>}
            {m.has_attachments && <p className="au-sub">Attachment not kept. Ask the sender to resend it to your own email.</p>}
            {m.text_excerpt ? <p className="au-text">{m.text_excerpt}</p> : <p className="au-sub">No text in this message.</p>}
            {links.length > 0 && <ul className="au-hrefs">{links.map((l) => <li key={l}><a className="au-link" href={l} title={l} {...OUT}>{host(l)}</a></li>)}</ul>}
            {m.expires_at && <p className="au-sub">Deleted on {longDate(m.expires_at, false)}. Receipts and rejections are kept 30 days.</p>}
        </article>
    )
}
