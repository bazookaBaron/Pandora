/**
 * Inbox Interview / Test / Offer tabs: one item per mail with the fields that matter for its type, grouped into
 * Upcoming / Needs action / Past. Pure (no React, no clock unless `now` is omitted) so it is unit-tested in
 * test/inbox-items.test.mjs.
 *
 *   item = { id, mailId, kind, company, role, facts: [string], when: ISO|null, due: ISO|null, dueLabel,
 *            action: { href, label } | null, action2: { href, label } | null, group: 'upcoming'|'action'|'past',
 *            hint: string|null, unread }
 */

export const GROUPS = [
    { id: 'upcoming', title: 'Upcoming' },
    { id: 'action', title: 'Needs action' },
    { id: 'past', title: 'Past' },
]

// how long a mail with no date stays in "Needs action"
const STALE_DAYS = { interview: 21, assessment: 14, offer: 30 }
// an interview stays upcoming until 2 hours after it starts (or its end time)
const GRACE_MS = 2 * 3600 * 1000
const DAY = 86_400_000

export const MEETING_LABEL = {
    zoom: 'Zoom', google_meet: 'Google Meet', teams: 'Teams', webex: 'Webex', chime: 'Chime', skype: 'Skype', hirevue: 'HireVue',
}
export const TYPE_LABEL = {
    technical: 'Technical', coding: 'Coding', system_design: 'System design', hiring_manager: 'Hiring manager',
    behavioral: 'Behavioural', hr: 'HR', recruiter_screen: 'Recruiter screen', panel: 'Panel',
}
const MODE_LABEL = { phone: 'Phone call', onsite: 'In person' }

export function safeHref(url) {
    try {
        const u = new URL(url)
        return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null
    } catch {
        return null
    }
}

const ms = (iso) => {
    if (!iso) return NaN
    const t = new Date(iso).getTime()
    return Number.isNaN(t) ? NaN : t
}

/** "in 45 min" / "in 5 h" / "in 3 d" / "5 h ago". */
export function fmtRelative(iso, now = Date.now()) {
    const t = ms(iso)
    if (Number.isNaN(t)) return ''
    const d = t - now
    const a = Math.abs(d)
    const v = a < 3600_000 ? `${Math.max(1, Math.round(a / 60_000))} min` : a < DAY ? `${Math.round(a / 3600_000)} h` : `${Math.round(a / DAY)} d`
    return d >= 0 ? `in ${v}` : `${v} ago`
}

/** Countdown to a deadline: "2 d 4 h left", "45 min left", "Closed". */
export function fmtCountdown(iso, now = Date.now()) {
    const t = ms(iso)
    if (Number.isNaN(t)) return ''
    const d = t - now
    if (d <= 0) return 'Closed'
    const days = Math.floor(d / DAY)
    const hours = Math.floor((d % DAY) / 3600_000)
    if (days >= 1) return hours ? `${days} d ${hours} h left` : `${days} d left`
    if (hours >= 1) return `${hours} h left`
    return `${Math.max(1, Math.round(d / 60_000))} min left`
}

/** "Tue, 24 Nov, 3:00 pm" in the viewer's time zone (year only when not this year). */
export function fmtWhen(iso, { time = true, now = Date.now() } = {}) {
    const t = ms(iso)
    if (Number.isNaN(t)) return null
    const d = new Date(t)
    const opts = { weekday: 'short', day: 'numeric', month: 'short' }
    if (d.getFullYear() !== new Date(now).getFullYear()) opts.year = 'numeric'
    if (time) Object.assign(opts, { hour: 'numeric', minute: '2-digit' })
    return d.toLocaleString('en-IN', opts)
}

function fresh(m, kind, now) {
    const r = ms(m.received_at)
    return Number.isNaN(r) || now - r <= STALE_DAYS[kind] * DAY
}

function interviewItem(m, iv, now) {
    const x = iv || {}
    const start = ms(x.starts_at)
    const end = Number.isNaN(ms(x.ends_at)) ? start + GRACE_MS : ms(x.ends_at)
    const join = safeHref(x.meeting_url)
    const pick = safeHref(x.schedule_url)
    const facts = [x.round, TYPE_LABEL[x.interview_type], x.duration_min ? `${x.duration_min} min` : null, MODE_LABEL[x.mode], join ? MEETING_LABEL[x.meeting_provider] : null].filter(Boolean)
    let group
    let action = null
    let action2 = null
    let hint = null
    if (!Number.isNaN(start)) {
        group = end >= now ? 'upcoming' : 'past'
        if (group === 'upcoming') {
            if (join) action = { href: join, label: 'Join' }
            if (pick) action2 = { href: pick, label: 'Reschedule' }
        }
    } else {
        group = fresh(m, 'interview', now) ? 'action' : 'past'
        if (pick) action = { href: pick, label: 'Pick a time' }
        else hint = 'Reply with your availability'
        if (join) action2 = { href: join, label: 'Join link' }
    }
    return {
        company: x.company || m.company || m.from_name || m.sender,
        role: x.role || null,
        facts,
        when: Number.isNaN(start) ? null : x.starts_at,
        due: null,
        group, action, action2, hint,
        tzAssumed: !!x.tz_assumed,
        location: x.location || null,
    }
}

function assessmentItem(m, now) {
    const x = m.details || {}
    const due = ms(x.deadline_at)
    const start = safeHref(x.test_url)
    const facts = [x.platform, x.duration_min ? `${x.duration_min} min` : null].filter(Boolean)
    let group
    if (!Number.isNaN(due)) group = due > now ? 'action' : 'past'
    else group = fresh(m, 'assessment', now) ? 'action' : 'past'
    return {
        company: x.company || m.company || m.from_name || m.sender,
        role: x.role || null,
        facts,
        when: null,
        due: Number.isNaN(due) ? null : x.deadline_at,
        dueHasTime: !!x.deadline_has_time,
        group,
        action: start && group !== 'past' ? { href: start, label: 'Start test' } : null,
        action2: null,
        hint: !start && group !== 'past' ? 'Test link is in the mail' : null,
    }
}

function offerItem(m, now) {
    const x = m.details || {}
    const due = ms(x.respond_by)
    let group
    if (!Number.isNaN(due)) group = due > now ? 'action' : 'past'
    else group = fresh(m, 'offer', now) ? 'action' : 'past'
    const facts = [x.ctc_text ? `CTC ${x.ctc_text}` : null, x.joining_date ? `Joins ${fmtWhen(`${x.joining_date}T12:00:00`, { time: false, now })}` : null].filter(Boolean)
    return {
        company: x.company || m.company || m.from_name || m.sender,
        role: x.role || null,
        facts,
        when: null,
        due: Number.isNaN(due) ? null : x.respond_by,
        group,
        action: null,
        action2: null,
        hint: group === 'action' ? (Number.isNaN(due) ? 'Reply to accept or ask questions' : 'Respond to the offer') : null,
    }
}

/**
 * @param {'interview'|'assessment'|'offer'} kind
 * @param {object[]} mails   inbox rows of that kind (with `details` for tests / offers)
 * @param {object[]} interviews  aa_interviews rows (GET /interviews), matched by mail_event_id
 */
export function buildItems(kind, mails, interviews = [], now = Date.now()) {
    const ivByMail = new Map((interviews || []).map((iv) => [String(iv.mail_event_id), iv]))
    return (mails || []).filter((m) => m && m.kind === kind).map((m) => {
        const base = kind === 'interview' ? interviewItem(m, ivByMail.get(String(m.id)), now) : kind === 'assessment' ? assessmentItem(m, now) : offerItem(m, now)
        return { id: m.id, mailId: m.id, kind, subject: m.subject || '', receivedAt: m.received_at, unread: !m.read_at, ...base }
    })
}

/** Items into Upcoming (soonest first), Needs action (closest deadline first, then newest), Past (newest first). */
export function groupItems(items) {
    const out = { upcoming: [], action: [], past: [] }
    for (const it of items || []) out[it.group].push(it)
    const key = (it) => ms(it.when || it.due)
    out.upcoming.sort((a, b) => key(a) - key(b))
    out.action.sort((a, b) => {
        const da = ms(a.due), db = ms(b.due)
        if (!Number.isNaN(da) || !Number.isNaN(db)) return (Number.isNaN(da) ? Infinity : da) - (Number.isNaN(db) ? Infinity : db)
        return ms(b.receivedAt) - ms(a.receivedAt)
    })
    out.past.sort((a, b) => (ms(b.when || b.due) || ms(b.receivedAt)) - (ms(a.when || a.due) || ms(a.receivedAt)))
    return out
}
