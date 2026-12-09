import { BadgeCheck, CalendarClock, ClipboardCheck } from 'lucide-react'
import { EmptyState } from '../../components/shared/states'
import { Row, SectionHead } from '../../components/ui'
import { EmptyArt } from './ui'
import { GROUPS, buildItems, fmtCountdown, fmtRelative, fmtWhen, groupItems } from './inboxItems'

const KIND = {
    interview: { icon: CalendarClock, noun: 'interview', empty: 'No interview invites yet', emptyMsg: 'Real interview invites (a time, a calendar invite or a link to pick a slot) show up here.' },
    assessment: { icon: ClipboardCheck, noun: 'test', empty: 'No tests yet', emptyMsg: 'Online assessments and coding tests (HackerRank, Codility, Mettl and others) show up here.' },
    offer: { icon: BadgeCheck, noun: 'offer', empty: 'No offers yet', emptyMsg: 'Offer letters show up here, with the pay, joining date and reply-by date when the mail says.' },
}
const GROUP_TONE = { upcoming: 'active', action: 'attention', past: 'history' }

/** Day + month block for the row's date (interview time or deadline); the kind icon when there is no date. */
function DateChip({ iso, kind }) {
    const d = iso ? new Date(iso) : null
    if (!d || Number.isNaN(d.getTime())) {
        const Icon = KIND[kind].icon
        return <span className="aa-dchip is-icon" aria-hidden="true"><Icon size={18} /></span>
    }
    return (
        <span className="aa-dchip" aria-hidden="true">
            <span className="aa-dchip-d">{d.toLocaleString('en-IN', { day: 'numeric' })}</span>
            <span className="aa-dchip-m">{d.toLocaleString('en-IN', { month: 'short' })}</span>
        </span>
    )
}

function whenLine(it, now) {
    if (it.kind === 'interview') return it.when ? `${fmtWhen(it.when, { now })}${it.tzAssumed ? ' (India time?)' : ''}` : null
    if (it.due) {
        const word = it.kind === 'offer' ? 'Reply by' : 'Due'
        return `${word} ${fmtWhen(it.due, { time: it.kind === 'assessment' && it.dueHasTime, now })}`
    }
    return null
}

function metaChip(it, now) {
    if (it.group === 'past') return null
    if (it.kind === 'interview' && it.when) return { text: fmtRelative(it.when, now), tone: 'active' }
    if (it.due) {
        const left = new Date(it.due).getTime() - now
        return { text: fmtCountdown(it.due, now), tone: left < 86_400_000 ? 'danger' : 'attention' }
    }
    return null
}

function Item({ it, now, onOpen }) {
    const past = it.group === 'past'
    const when = whenLine(it, now)
    const second = [...it.facts, it.location].filter(Boolean).join(' · ')
    const chip = metaChip(it, now)
    const actions = !past && (it.action || it.action2) ? (
        <span className="aa-quiet-acts">
            {it.action && <a className="aa-quiet is-main" href={it.action.href} target="_blank" rel="noopener noreferrer nofollow" title={it.action.href}>{it.action.label} ↗</a>}
            {it.action2 && <a className="aa-quiet" href={it.action2.href} target="_blank" rel="noopener noreferrer nofollow" title={it.action2.href}>{it.action2.label}</a>}
        </span>
    ) : undefined
    const title = (
        <>
            <span className="aa-b-co">{it.company || 'Unknown company'}</span>
            {it.role && <span className="aa-b-role"> · {it.role}</span>}
        </>
    )
    const sub = (
        <>
            {when && <span className="aa-b-when">{when}</span>}
            {second && <span className="aa-b-facts">{second}</span>}
            {it.hint && <span className="aa-b-hint">{it.hint}</span>}
            {chip && <span className={`sys-lrow-meta is-toned tone-${chip.tone} aa-b-chip`}>{chip.text}</span>}
        </>
    )
    return (
        <li>
            <Row
                className={`aa-b-row${past ? ' is-past' : ''}${it.unread ? ' is-unread' : ''}`}
                leading={<DateChip iso={it.when || it.due} kind={it.kind} />}
                title={title}
                sub={sub}
                trailing={actions}
                onClick={() => onOpen(it.mailId)}
                aria-label={`${it.company || ''}${it.role ? `, ${it.role}` : ''}${when ? `, ${when}` : ''}. Open the mail`}
            />
        </li>
    )
}

/** Interview / Test / Offer tab: Upcoming, Needs action, Past. Rows open the mail sheet; links open the site. */
export default function ActionBoard({ kind, mails, interviews, onOpen, now = Date.now() }) {
    const items = buildItems(kind, mails, interviews, now)
    if (!items.length) {
        return <EmptyState icon={<EmptyArt kind="inbox" tone="active" />} title={KIND[kind].empty} message={KIND[kind].emptyMsg} />
    }
    const groups = groupItems(items)
    return (
        <div className="aa-board">
            {GROUPS.filter((g) => groups[g.id].length).map((g) => (
                <section key={g.id} aria-labelledby={`aa-b-${kind}-${g.id}`} className="aa-b-sec">
                    <SectionHead id={`aa-b-${kind}-${g.id}`} title={g.title} count={groups[g.id].length} tone={GROUP_TONE[g.id]} />
                    <ul className="sys-rows aa-b-list" aria-label={g.title}>
                        {groups[g.id].map((it) => <Item key={it.id} it={it} now={now} onOpen={onOpen} />)}
                    </ul>
                </section>
            ))}
        </div>
    )
}
