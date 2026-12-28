// Pure rules of the market pages, shared by the server, the pages and the tests (PLAN-market-analytics.md, section 14).
// Missing days are gaps, never zeros. Unknown is null, never a guess.

export const COUNTRIES = ['US', 'IN', 'EU']
export const COUNTRY_NAME = { US: 'the United States', IN: 'India', EU: 'Europe' }
export const COUNTRY_LABEL = { US: 'United States', IN: 'India', EU: 'Europe' }
export const WINDOWS = { '30d': { label: '30 days', span: 30, unit: 'day' }, '6m': { label: '6 months', span: 26, unit: 'week' } }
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
const finite = (v) => typeof v === 'number' && Number.isFinite(v)

/**
 * Rows of one role -> the points of a window, one per calendar step ending at the newest row. A step without a row has
 * null values (a gap). The series starts at the first step we have, so an empty past is not drawn.
 */
export function series(rows, { key, step, span }) {
    const sorted = [...(rows || [])].filter((r) => r && r[key]).sort((a, b) => (a[key] < b[key] ? -1 : 1))
    if (!sorted.length) return { points: [], rows: [], collected: 0, span }
    const last = sorted[sorted.length - 1][key]
    const from = addDays(last, -(span - 1) * step)
    const inside = sorted.filter((r) => r[key] >= from)
    const by = new Map(inside.map((r) => [r[key], r]))
    const points = []
    for (let d = inside[0][key]; d <= last; d = addDays(d, step)) {
        const r = by.get(d)
        points.push({ date: d, open: r ? r.open : null, new: r ? r.new : null, closed: r ? r.closed : null })
    }
    return { points, rows: inside, collected: inside.length, span }
}
export const dailySeries = (rows, span = WINDOWS['30d'].span) => series(rows, { key: 'day', step: 1, span })
export const weeklySeries = (rows, span = WINDOWS['6m'].span) => series(rows, { key: 'week', step: 7, span })

/** Our own weekly history is long enough from here on; the older count is then no longer shown. */
export const OWN_WEEKS = 12
/**
 * The older count (market_past) as a weekly series with gaps. The way of counting changed between its parts, so the
 * change compares the first and last week of the newest part only.
 */
export function pastSeries(rows) {
    const { points, rows: inside } = series(rows, { key: 'week', step: 7, span: WINDOWS['6m'].span })
    const by = new Map(inside.map((r) => [r.week, r]))
    const of = (key, scale = 1) => points.map((p) => { const v = by.get(p.date)?.[key]; return { date: p.date, value: v === null || v === undefined ? null : Math.round(Number(v) * scale * 10) / 10 } })
    const last = inside[inside.length - 1]
    const part = inside.filter((r) => r.part === last.part)
    const ok = part.length >= MIN_POINTS && part[0].open >= MIN_SAMPLE && last.open >= MIN_SAMPLE
    return {
        open: of('open'), new: of('new'), remote: of('remote_share', 100), pay: of('pay_usd_p50'),
        collected: inside.length, split: new Set(inside.map((r) => r.part)).size > 1,
        change: ok ? last.open / part[0].open - 1 : null,
        weeks: ok ? Math.round((at(last.week) - at(part[0].week)) / (7 * DAY_MS)) : 0,
    }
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
