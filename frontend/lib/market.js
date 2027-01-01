/**
 * Reads the market_* totals (sql/78_market_analytics.sql, sql/79_market_past.sql) for the /market pages. Server only.
 * Until our own daily count has rows, the answers come from the older weekly count (basis "past"); without either they are
 * "not ready". Every list is read page by page, so the 1,000 row limit cuts nothing.
 */
import { cached } from './microCache.js'
import { companyName } from './companyName.js'
import { fieldInfo, roleInfo } from './marketCatalog.js'
import { combineDays, combineNow, combinePast, combineWeeks } from './marketCombine.js'
import { COUNTRIES, ENOUGH_JOBS, OWN_WEEKS, SCOPES, TECH_FIELDS, fieldsOf, isRoleKey, monthOfDays } from './marketMath.js'

const TTL_MS = 10 * 60_000
// numbers change once a day: an old answer goes out at once and is refreshed behind it
const STALE = { staleMs: 24 * 60 * 60_000 }
const LIGHT = 'role,label,field,kind,open,new7,companies,change30,remote_share,pay_cur,pay_p50'
const DAY_COLS = 'day,open,new,closed,companies,remote,lfl_now,lfl_prev'
const WEEK_COLS = 'week,days,open,new,closed,companies,remote,lfl'
// From 1 January 2027 India's jobs are kept for 60 days, not 15: the weeks before count five times fewer and would draw a jump
const WEEKS_FROM = { IN: '2027-01-04' }
const PAST_COLS = 'role,week,open,new,remote_share,pay_usd_p50,part'

export const marketEnabled = (env = process.env) => env.MARKET_ENABLED === '1'
/** Generated sample data, for a local preview only. */
export const fixturesAllowed = (env = process.env) =>
    env.MARKET_FIXTURES === '1' && env.NODE_ENV !== 'production' && !Object.keys(env).some((k) => k.startsWith('RAILWAY_'))

export const missingTable = (e) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|schema cache|could not find the table/i.test(String(e.message || '')))

/**
 * All rows of a query, whatever the API's row limit is. `build` returns a fresh ordered query. A query that asks for the exact
 * count needs no extra empty page to know it is done (each call to the database costs about half a second).
 */
export async function fetchAll(build, page = 1000) {
    const out = []
    for (;;) {
        const { data, error, count } = await build().range(out.length, out.length + page - 1)
        // rows went away between two pages
        if (error && out.length && error.code === 'PGRST103') return out
        if (error) throw error
        if (!data?.length) return out
        out.push(...data)
        if (Number.isInteger(count) && out.length >= count) return out
        if (out.length > 100_000) throw new Error('market: too many rows')
    }
}

const num = (v) => (v === null || v === undefined ? null : Number(v))
const naming = (list) => list.map((c) => ({ ...c, name: companyName(c.name, c.slug) }))
const named = (stats) => ({
    ...stats, ...(Array.isArray(stats.companies) ? { companies: naming(stats.companies) } : {}),
    ...(Array.isArray(stats.new_companies?.top) ? { new_companies: { ...stats.new_companies, top: naming(stats.new_companies.top) } } : {}),
})
/** A row for the pages. `month`: we really have about 30 days, so the stored 30-day change may be shown. */
const light = (r, month) => ({
    ...r, change30: month ? num(r.change30) : null, remote_share: num(r.remote_share), ...('entry_share' in r ? { entry_share: num(r.entry_share) } : {}), ...(r.stats ? { stats: named(r.stats) } : {}),
})
const listed = ({ kind, ...r }, month) => light(r, month)
const top = (list, n, key = 'n') => [...(list || [])].sort((a, b) => b[key] - a[key]).slice(0, n)
const pick = (rows, keys) => rows.map((r) => Object.fromEntries(keys.map((k) => [k, r[k] ?? null])))

/** The small answer (view=compact): the same numbers as the full one, only the first of each list and short series. */
export function compact(o) {
    if (!o.ready) return o
    const own = o.basis === 'own'
    const last = o.past[o.past.length - 1]
    const newest = (o.pastRoles || []).map((r) => ({ ...r, open: r.open[r.open.length - 1] || 0, pay_cur: r.pay_p50 ? 'USD' : null, change30: null })).filter((r) => r.open > 0)
    const roles = own ? o.roles : newest
    const all = own ? o.all : last && { role: o.field ? `field:${o.field.id}` : '*', label: o.field?.label || 'All jobs', open: last.open, remote_share: last.remote_share, pay_cur: last.pay_usd_p50 ? 'USD' : null, pay_p50: last.pay_usd_p50 }
    const pay = all?.stats?.pay
    return {
        ready: true, basis: o.basis, country: o.country, scope: o.scope, field: o.field || null, run: o.run && { day: o.run.day, boards: o.run.boards, days: o.run.days }, ...(o.sample ? { sample: true } : {}),
        all: all ? { ...pick([all], ['role', 'label', 'open', 'new7', 'companies', 'change30', 'remote_share'])[0], pay_cur: pay?.cur ?? all.pay_cur ?? null, pay_p50: pay?.p50 ?? all.pay_p50 ?? null } : null,
        roles_total: roles.length, roles: pick(top(roles, 10, 'open'), ['role', 'label', 'field', 'open', 'change30', 'remote_share', 'pay_cur', 'pay_p50']),
        fields: top(own ? o.fields : fieldsOf(newest, o.fieldLabels), 40, 'open').map((f) => ({ id: f.field, label: f.label, open: f.open })),
        companies: pick(top(all?.stats?.companies, 10), ['slug', 'name', 'n']), cities: pick(top(all?.stats?.cities, 10), ['k', 'n']),
        daily: pick((o.daily || []).slice(-30), ['day', 'open', 'new']), weekly: pick((o.weekly || []).slice(-26), ['week', 'open', 'new']), past: pick(o.past.slice(-26), ['week', 'open', 'new', 'part']),
    }
}
const TECH_KEYS = TECH_FIELDS.map((f) => `field:${f}`)

function runInfo(runs) {
    const r = runs[runs.length - 1]
    if (!r) return null
    const part = (v) => (r.jobs > 0 ? v / r.jobs : null)
    return {
        day: r.day, boards: r.boards_answered, jobs: r.jobs, days: runs.length,
        unmappedShare: part(r.unmapped), descShare: part(r.desc_known), payShare: part(r.pay_known), levelUnknownShare: part(r.level_unknown),
    }
}

let instances = 0
export function createMarketService({ db, sample = false }) {
    const ns = `market:${++instances}`
    const keep = (key, fn) => cached(`${ns}:${key}`, TTL_MS, fn, STALE)
    const table = (name, cols) => () => db.from(name).select(cols, { count: 'exact' })
    const guard = async (fn, fallback) => {
        try { return await fn() } catch (e) { if (missingTable(e)) return fallback; throw e }
    }
    const tag = (o) => (sample ? { ...o, sample: true } : o)

    // ── the older count: one read per country, shared by every page. Map: role -> weekly rows
    const past = (country) => keep(`past:${country}`, () => guard(async () => {
        const by = new Map()
        for (const { role, ...r } of await fetchAll(() => table('market_past', PAST_COLS)().eq('country', country).order('role').order('week'))) {
            if (!by.has(role)) by.set(role, [])
            by.get(role).push({ ...r, remote_share: num(r.remote_share), pay_usd_p50: num(r.pay_usd_p50) })
        }
        return by
    }, new Map()))
    const pastKeys = (by, field) => [...by.keys()].filter((k) => k !== '*' && (field ? field(roleInfo(k)?.field) : roleInfo(k)))
    /** Weekly rows of a role, or of a field (its roles added up). */
    const pastRows = (by, key) => {
        if (!key.startsWith('field:')) return by.get(key) || []
        return combinePast(pastKeys(by, (f) => f === key.slice(6)).flatMap((k) => by.get(k)))
    }
    const newest = (rows) => rows[rows.length - 1]
    /** The weekly rows of the page and, for the same weeks, the open jobs of every role. */
    const history = async (country, scope, field) => {
        const by = await past(country)
        const keys = pastKeys(by, field ? (f) => f === field : scope === 'tech' ? (f) => TECH_FIELDS.includes(f) : null)
        const rows = field || scope === 'tech' ? combinePast(keys.flatMap((k) => by.get(k))) : by.get('*') || []
        const roles = keys.map((k) => {
            const open = new Map(by.get(k).map((r) => [r.week, r.open]))
            const last = newest(by.get(k))
            return { ...roleInfo(k), remote_share: last.remote_share, pay_p50: last.pay_usd_p50, open: rows.map((r) => open.get(r.week) ?? null) }
        })
        return { past: rows, pastRoles: roles, fieldLabels: Object.fromEntries(roles.map((r) => [r.field, fieldInfo(r.field).label])) }
    }

    // ── our own daily count
    const seriesOf = (country, roles) => guard(async () => {
        const read = (name, cols, key) => fetchAll(() => table(name, cols)().eq('country', country).in('role', roles).order(key).order('role'))
        const [daily, weekly] = await Promise.all([read('market_day', DAY_COLS, 'day'), read('market_week', WEEK_COLS, 'week')])
        return { daily, weekly: weekly.filter((w) => w.week >= (WEEKS_FROM[country] || '')) }
    }, { daily: [], weekly: [] })
    const runs = () => keep('runs', () => guard(() => fetchAll(() => table('market_run', '*')().order('day')), []))
    const nowRows = (country, roles) => guard(() => fetchAll(() => table('market_now', '*')().eq('country', country).in('role', roles).order('role')), [])
    const allCountries = (role) => guard(() => fetchAll(() => table('market_now', '*')().eq('role', role).order('country')), [])
    const anyRow = () => guard(async () => {
        const { data, error } = await db.from('market_now').select('role').limit(1)
        if (error) throw error
        return !!data?.length
    }, false)

    /** Newest week of the older count per country, largest first. */
    const pastMarkets = async (key) => (await Promise.all(COUNTRIES.map(async (country) => ({ country, row: newest(pastRows(await past(country), key)) }))))
        .filter((m) => m.row?.open > 0)

    // Every read of a page goes out at once: the database answers in a few milliseconds, the way there and back is what takes time.
    async function overview(country, scope, field) {
        const tech = !field && scope === 'tech'
        const keys = field ? [`field:${field}`] : tech ? TECH_KEYS : ['*']
        const tagged = field ? { field: { id: field, label: fieldInfo(field).label } } : {}
        const listRows = () => { const q = table('market_now', LIGHT)().eq('country', country); return (field ? q.eq('field', field) : q).order('role') }
        const [total, old, rows, s, run] = await Promise.all([nowRows(country, keys), history(country, scope, field), guard(() => fetchAll(listRows), []), seriesOf(country, keys), runs()])
        if (!total.length) {
            return tag(old.past.length ? { ready: true, basis: 'past', country, scope, ...tagged, run: null, ...old } : { ready: false, country })
        }
        const month = monthOfDays(run)
        const daily = tech ? combineDays(s.daily) : s.daily
        const weekly = tech ? combineWeeks(s.weekly) : s.weekly
        const of = (kind) => rows.filter((r) => r.kind === kind && (!tech || TECH_FIELDS.includes(r.field))).map((r) => listed(r, month))
        return tag({
            ready: true, basis: 'own', country, scope, ...tagged, run: runInfo(run), all: light(tech ? combineNow(total, daily, { role: '*', label: 'All tech jobs' }) : total[0], month),
            fields: field ? [] : of('field'), roles: of('role'), daily, weekly, ...(weekly.length < OWN_WEEKS ? old : { past: [], pastRoles: [] }),
        })
    }

    async function role(key, country) {
        const info = key.startsWith('field:') ? fieldInfo(key.slice(6)) : roleInfo(key)
        // the job count is asked for by the catalogue's name at once; a role with another name asks again below
        const [rows, by, s, run, count] = await Promise.all([allCountries(key), past(country), seriesOf(country, [key]), runs(), info && !key.startsWith('field:') ? applyCount(country, info.label) : null])
        const old = pastRows(by, key)
        if (!rows.length) {
            const markets = info ? await pastMarkets(key) : []
            const countries = markets.map((m) => m.country)
            const label = info?.label
            if (!countries.length) return tag(await anyRow() || by.size ? { ready: true, found: false, country, countries } : { ready: false, country })
            if (!countries.includes(country)) return tag({ ready: true, found: false, country, countries, label })
            const isRole = !key.startsWith('field:')
            const last = newest(old)
            return tag({
                ready: true, found: true, basis: 'past', country, countries, run: null,
                role: { role: key, label, field: info.field, kind: isRole ? 'role' : 'field', open: last.open, remote_share: last.remote_share },
                field: isRole ? { role: `field:${info.field}`, label: fieldInfo(info.field).label } : null,
                applyable: count, daily: [], weekly: [], past: old,
            })
        }
        const countries = rows.filter((r) => r.open > 0).map((r) => r.country)
        const row = rows.find((r) => r.country === country)
        if (!row) return tag({ ready: true, found: false, country, countries, label: rows[0].label })
        const applyable = row.kind !== 'role' ? null : row.label === info?.label ? count : await applyCount(country, row.label)
        const field = row.kind === 'role' && fieldInfo(row.field)
        return tag({
            ready: true, found: true, basis: 'own', country, countries, run: runInfo(run), role: light(row, monthOfDays(run)),
            field: field ? { role: field.role, label: field.label } : null, applyable, ...s, past: s.weekly.length < OWN_WEEKS ? old : [],
        })
    }

    const service = {
        overview: (country, scope = 'all', field = null) => (field ? keep(`ov:${country}:field:${field}`, () => overview(country, 'all', field)) : keep(`ov:${country}:${scope}`, () => overview(country, scope))),

        /** Search box: roles and fields from the numbers already loaded, companies from the database (sql/81). */
        suggest: async (q, country, limit = 6) => {
            const words = q.toLowerCase().split(/\s+/).filter(Boolean)
            const find = (list) => list.filter((r) => words.every((w) => r.label.toLowerCase().includes(w)))
                .sort((a, b) => b.label.toLowerCase().startsWith(words[0]) - a.label.toLowerCase().startsWith(words[0]) || b.open - a.open).slice(0, limit)
            const [o, companies] = await Promise.all([service.overview(country), companySearch(q, country, limit)])
            if (!o.ready) return { ready: false, country }
            const roles = o.basis === 'own' ? o.roles : o.pastRoles.map((r) => ({ ...r, open: r.open[r.open.length - 1] || 0 })).filter((r) => r.open > 0)
            const fields = o.basis === 'own' ? o.fields : fieldsOf(roles, o.fieldLabels)
            return { ready: true, country, roles: pick(find(roles), ['role', 'label', 'field', 'open']), fields: find(fields).map((f) => ({ id: f.field, label: f.label, open: f.open })), companies }
        },
        role: (key, country) => keep(`role:${country}:${key}`, () => role(key, country)),

        /** For the page head: the role's name and its largest market. null = no such role (or nothing collected). */
        head: (key) => keep(`head:${key}`, async () => {
            if (key !== '*' && !isRoleKey(key)) return null
            const top = (list) => list.reduce((a, r) => (r.open > a.open ? r : a))
            const rows = await allCountries(key)
            if (rows.length) { const t = top(rows); return { label: t.label, country: t.country, open: t.open, basis: 'own' } }
            const info = key === '*' ? { label: 'All jobs' } : key.startsWith('field:') ? fieldInfo(key.slice(6)) : roleInfo(key)
            const markets = info ? await pastMarkets(key) : []
            if (!markets.length) return null
            const t = top(markets.map((m) => ({ country: m.country, open: m.row.open })))
            return { label: info.label, ...t, basis: 'past' }
        }),

        /** Roles with enough open jobs in some country, for the sitemap. */
        indexable: () => keep('sitemap', async () => {
            const rows = await guard(() => fetchAll(() => table('market_now', 'role,country,open')().eq('kind', 'role').gte('open', ENOUGH_JOBS).order('role').order('country')), [])
            if (rows.length || await anyRow()) return [...new Set(rows.map((r) => r.role))].filter(isRoleKey)
            const maps = await Promise.all(COUNTRIES.map(past))
            return [...new Set(maps.flatMap((by) => pastKeys(by).filter((k) => newest(by.get(k)).open >= ENOUGH_JOBS)))].sort()
        }),

        /** Loads what every visitor needs first, so nobody waits for the database after a start. */
        warm: async () => { for (const country of COUNTRIES) await Promise.all(SCOPES.map((scope) => service.overview(country, scope))) },
    }
    return service

    async function companySearch(q, country, limit) {
        if (!db.rpc) return []
        const { data, error } = await db.rpc('market_company_search', { p_q: q, p_country: country, p_limit: limit })
        if (error?.code === 'PGRST202' || error?.code === '42883' || missingTable(error)) return []
        if (error) throw error
        return (data || []).map((c) => ({ slug: c.slug, name: companyName(c.name, c.slug), open: Number(c.open) }))
    }

    // "jobs we can apply to for you": the applier's own daily count for this role name; hidden when there is none
    async function applyCount(country, label) {
        return guard(async () => {
            const { data, error } = await db.from('aa_role_counts').select('n').eq('country', country).eq('role', label).maybeSingle()
            if (error) throw error
            return data ? Number(data.n) || 0 : null
        }, null)
    }
}
