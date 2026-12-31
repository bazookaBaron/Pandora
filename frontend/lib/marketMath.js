// Pure rules of the market pages, shared by the server, the pages and the tests (PLAN-market-analytics.md, section 14).
// Missing days are gaps, never zeros. Unknown is null, never a guess.

export const COUNTRIES = ['US', 'IN', 'EU']
export const COUNTRY_NAME = { US: 'the United States', IN: 'India', EU: 'Europe' }
export const COUNTRY_LABEL = { US: 'United States', IN: 'India', EU: 'Europe' }
/** The fields that count as tech (config/roleCatalog.json, tech: true; a test keeps the two the same). */
export const TECH_FIELDS = ['software', 'data_ai', 'devops_it', 'qa', 'security', 'erp_crm']
export const SCOPES = ['all', 'tech']
/** The date picker goes back this far; the tables keep a little more. */
export const MAX_MONTHS = 6
/** A trend line and a percentage need this many points. */
export const MIN_POINTS = 4
/** A share or a percent change needs this many jobs or adverts behind it. */
export const MIN_SAMPLE = 20
/** A role gets its own indexed page at this many open jobs. */
export const ENOUGH_JOBS = 30
/** Rising and falling lists only take roles this big, so tiny ones cannot top them. */
export const MOVER_JOBS = 100

// role keys written by the crawler: a slug, or field:<catalogue id>. '*' (whole market) is never a public page.
// The crawler's slugs are a-z, 0-9 and "-" (".NET Developer" is dotnet-developer, "C++ Developer" is cpp-developer).
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/
const FIELD = /^field:[a-z0-9_]{1,40}$/
export const isRoleKey = (v) => typeof v === 'string' && (FIELD.test(v) || SLUG.test(v))
export const rolePath = (base, role) => `${base}/${encodeURIComponent(role).replace(/%3A/g, ':')}`

const DAY_MS = 86_400_000
const at = (d) => Date.parse(`${d}T00:00:00Z`)
export const addDays = (d, n) => new Date(at(d) + n * DAY_MS).toISOString().slice(0, 10)
export const finite = (v) => typeof v === 'number' && Number.isFinite(v)

const isDate = (d) => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(at(d)) && addDays(d, 0) === d
/** The same day `n` months earlier; the last day of the month when there is no such day. */
export function monthsBack(d, n) {
    const [y, m, day] = d.split('-').map(Number)
    const end = new Date(Date.UTC(y, m - n, 0)).getUTCDate()
    return new Date(Date.UTC(y, m - 1 - n, Math.min(day, end))).toISOString().slice(0, 10)
}
/** The chosen dates, kept between six months ago and today. Anything unusable falls back to the whole period. */
export function rangeOf(from, to, today) {
    const min = monthsBack(today, MAX_MONTHS)
    const fit = (d, other) => (!isDate(d) ? other : d < min ? min : d > today ? today : d)
    const a = fit(from, min); const b = fit(to, today)
    return { from: a <= b ? a : b, to: a <= b ? b : a, min, max: today }
}

const inDays = (rows, { from, to }) => (rows || []).filter((r) => r.day >= from && r.day <= to)
/** Weeks (Monday dates) that share a day with the range. */
const inWeeks = (rows, { from, to }) => (rows || []).filter((r) => addDays(r.week, 6) >= from && r.week <= to)

/** Sorted rows -> one point per calendar step, first row to last row. A step without a row has null values (a gap). */
export function series(rows, key, step) {
    const sorted = [...rows].sort((a, b) => (a[key] < b[key] ? -1 : 1))
    if (!sorted.length) return { points: [], rows: [], collected: 0 }
    const by = new Map(sorted.map((r) => [r[key], r]))
    const points = []
    for (let d = sorted[0][key]; d <= sorted[sorted.length - 1][key]; d = addDays(d, step)) {
        const r = by.get(d)
        points.push({ date: d, open: r ? r.open : null, new: r ? r.new : null, closed: r ? r.closed : null })
    }
    return { points, rows: sorted, collected: sorted.length }
}
/** Our own count over the chosen dates: by day for short ranges or while there are only a few weeks, else by week. */
export function ownSeries({ daily, weekly }, range) {
    const days = inDays(daily, range); const weeks = inWeeks(weekly, range)
    const short = (at(range.to) - at(range.from)) / DAY_MS <= 45
    const byDay = days.length > 0 && (short || weeks.length < MIN_POINTS)
    const s = byDay ? series(days, 'day', 1) : series(weeks, 'week', 7)
    return { ...s, unit: byDay ? 'day' : 'week', change: byDay ? changeOfDays(s.rows) : changeOfWeeks(s.rows) }
}

/** Our own weekly history is long enough from here on; the older count is then no longer shown. */
export const OWN_WEEKS = 12

/** The weeks a change may compare: the newest part of the range, because the way of counting changed between parts. */
const newestPart = (rows) => rows.filter((r) => r.part === rows[rows.length - 1]?.part)
const changeIn = (a, b) => (a >= MIN_SAMPLE && b >= MIN_SAMPLE ? b / a - 1 : null)

/** The older count (market_past) over the chosen dates, as weekly series with gaps. */
export function pastSeries(rows, range) {
    const { points, rows: inside } = series(inWeeks(rows, range), 'week', 7)
    const by = new Map(inside.map((r) => [r.week, r]))
    const of = (key, scale = 1) => points.map((p) => { const v = by.get(p.date)?.[key]; return { date: p.date, value: v === null || v === undefined ? null : Math.round(Number(v) * scale * 10) / 10 } })
    const last = inside[inside.length - 1] || null
    const part = newestPart(inside)
    const change = part.length >= MIN_POINTS ? changeIn(part[0].open, last.open) : null
    return {
        open: of('open'), new: of('new'), remote: of('remote_share', 100), pay: of('pay_usd_p50'),
        collected: inside.length, split: new Set(inside.map((r) => r.part)).size > 1, last,
        added: inside.reduce((a, r) => a + (r.new || 0), 0),
        change, since: change === null ? null : part[0].week, weeks: change === null ? 0 : Math.round((at(last.week) - at(part[0].week)) / (7 * DAY_MS)),
    }
}

/**
 * The role list from the older count for the chosen dates, in the shape of the daily list (`change30` = the change in these
 * dates). `past` are the weekly rows of the page; every role carries its open jobs for the same weeks.
 */
export function pastRoles({ past, pastRoles: list }, range) {
    const weeks = (past || []).map((r, i) => ({ ...r, i })).filter((r) => inWeeks([r], range).length)
    if (!weeks.length) return []
    const part = newestPart(weeks)
    const end = weeks[weeks.length - 1].i
    // remote share and pay are known for the newest week only
    const newest = end === past.length - 1
    return (list || []).filter((r) => r.open[end] > 0).map((r) => ({
        role: r.role, label: r.label, field: r.field, open: r.open[end], remote_share: newest ? r.remote_share : null, pay_p50: newest ? r.pay_p50 : null, pay_cur: 'USD',
        change30: part.length >= MIN_POINTS ? changeIn(r.open[part[0].i], r.open[end]) : null,
    }))
}
/** Fields of a role list, by adding their roles. */
export function fieldsOf(roles, labels) {
    const by = new Map()
    for (const r of roles) by.set(r.field, (by.get(r.field) || 0) + r.open)
    return [...by].map(([id, open]) => ({ role: `field:${id}`, field: id, label: labels?.[id] || id, open }))
}

/** Product of ratios minus 1; null without a usable ratio. */
export function fairChange(ratios) {
    const use = (ratios || []).filter((r) => finite(r) && r > 0)
    return use.length ? use.reduce((a, r) => a * r, 1) - 1 : null
}
/** Fair change over daily rows: only boards that answered on both days (lfl_now / lfl_prev). */
export function changeOfDays(rows) {
    if (!rows || rows.length < MIN_POINTS) return null
    return fairChange(rows.slice(1).map((r) => (r.lfl_prev > 0 ? r.lfl_now / r.lfl_prev : null)))
}
/** A "30-day change" needs two days that are really about 30 days apart: the newest and one 27 to 30 days before it. */
export function monthOfDays(runs) {
    const last = runs?.[runs.length - 1]?.day
    return !!last && runs.some((r) => r.day >= addDays(last, -30) && r.day <= addDays(last, -27))
}
/** The same over weekly rows: market_week.lfl is already the product of its days. */
export function changeOfWeeks(rows) {
    if (!rows || rows.length < MIN_POINTS) return null
    return fairChange(rows.slice(1).map((r) => (r.lfl === null || r.lfl === undefined ? null : Number(r.lfl))))
}

export const share = (part, whole) => (finite(part) && finite(whole) && whole > 0 ? Math.min(1, Math.max(0, part / whole)) : null)
export const percent = (v) => (finite(v) ? (v > 0 && v < 0.005 ? 'under 1%' : `${Math.round(v * 100)}%`) : null)
/** "+3%" | "-2%" | "0%"; null when unknown. */
export function signed(v) {
    if (!finite(v)) return null
    const n = Math.round(v * 100)
    return n > 0 ? `+${n}%` : `${n}%`
}
export const count = (n, country) => (finite(n) ? n.toLocaleString(country === 'IN' ? 'en-IN' : 'en-US') : '')

/** Yearly pay in the local way: $145k, €62k, ₹18.5 lakh, ₹1.2 crore. null when unknown. */
export function money(v, currency) {
    if (!finite(v) || v <= 0) return null
    const trim = (n) => String(Math.round(n * 10) / 10)
    if (currency === 'INR') {
        if (v >= 1e7) return `₹${trim(v / 1e7)} crore`
        if (v >= 1e5) return `₹${trim(v / 1e5)} lakh`
        return `₹${v.toLocaleString('en-IN')}`
    }
    const sign = currency === 'EUR' ? '€' : currency === 'USD' ? '$' : currency ? `${currency} ` : ''
    return v >= 1000 ? `${sign}${Math.round(v / 1000)}k` : `${sign}${v}`
}

export function dateLabel(d, withYear = false) {
    const t = at(String(d || '').slice(0, 10))
    return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC', ...(withYear ? { year: 'numeric' } : {}) }) : ''
}

/** Roles of the list: search, field filter, sort. Unknown values sort last either way. */
export function filterRoles(roles, { q = '', field = '', sort = 'open', dir = 'desc' } = {}) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const key = { open: 'open', change: 'change30', pay: 'pay_p50', remote: 'remote_share', name: 'label' }[sort] || 'open'
    const out = (roles || []).filter((r) => (!field || r.field === field) && words.every((w) => String(r.label).toLowerCase().includes(w)))
    const sign = dir === 'asc' ? 1 : -1
    return out.sort((a, b) => {
        const x = a[key]; const y = b[key]
        if (x === y) return a.label.localeCompare(b.label)
        if (x === null || x === undefined) return 1
        if (y === null || y === undefined) return -1
        return (key === 'label' ? x.localeCompare(y) : x - y) * sign
    })
}

export function movers(roles, n = 5) {
    const big = (roles || []).filter((r) => r.open >= MOVER_JOBS && finite(r.change30))
    return {
        up: big.filter((r) => Math.round(r.change30 * 100) > 0).sort((a, b) => b.change30 - a.change30).slice(0, n),
        down: big.filter((r) => Math.round(r.change30 * 100) < 0).sort((a, b) => a.change30 - b.change30).slice(0, n),
    }
}
