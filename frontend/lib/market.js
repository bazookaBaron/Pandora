/**
 * Reads the market_* totals (sql/78_market_analytics.sql, sql/79_market_past.sql) for the /market pages. Server only.
 * Until our own daily count has rows, the answers come from the older weekly count (basis "past"); without either they are
 * "not ready". Every list is read page by page, so the 1,000 row limit cuts nothing.
 */
import { cached } from './microCache.js'
import { fieldInfo, roleInfo } from './marketCatalog.js'
import { combineDays, combineNow, combinePast, combineWeeks } from './marketCombine.js'
import { COUNTRIES, ENOUGH_JOBS, OWN_WEEKS, SCOPES, TECH_FIELDS, isRoleKey } from './marketMath.js'

const TTL_MS = 10 * 60_000
// numbers change once a day: an old answer goes out at once and is refreshed behind it
const STALE = { staleMs: 24 * 60 * 60_000 }
const LIGHT = 'role,label,field,kind,open,change30,remote_share,pay_cur,pay_p50'
const DAY_COLS = 'day,open,new,closed,companies,remote,lfl_now,lfl_prev'
const WEEK_COLS = 'week,days,open,new,closed,companies,remote,lfl'
const PAST_COLS = 'role,week,open,new,remote_share,pay_usd_p50,part'

export const marketEnabled = (env = process.env) => env.MARKET_ENABLED === '1'
/** Generated sample data, for a local preview only. */
export const fixturesAllowed = (env = process.env) =>
    env.MARKET_FIXTURES === '1' && env.NODE_ENV !== 'production' && !Object.keys(env).some((k) => k.startsWith('RAILWAY_'))

export const missingTable = (e) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|schema cache|could not find the table/i.test(String(e.message || '')))

/** All rows of a query, whatever the API's row limit is. `build` returns a fresh ordered query. */
export async function fetchAll(build, page = 1000) {
    const out = []
    for (;;) {
        const { data, error } = await build().range(out.length, out.length + page - 1)
        if (error) throw error
        if (!data?.length) return out
        out.push(...data)
        if (out.length > 100_000) throw new Error('market: too many rows')
    }
}

const num = (v) => (v === null || v === undefined ? null : Number(v))
const light = (r) => ({ ...r, change30: num(r.change30), remote_share: num(r.remote_share), ...('entry_share' in r ? { entry_share: num(r.entry_share) } : {}) })
const listed = ({ kind, ...r }) => light(r)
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
    const table = (name, cols) => () => db.from(name).select(cols)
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
    const history = async (country, scope) => {
        const by = await past(country)
        const keys = pastKeys(by, scope === 'tech' ? (f) => TECH_FIELDS.includes(f) : null)
        const rows = scope === 'tech' ? combinePast(keys.flatMap((k) => by.get(k))) : by.get('*') || []
        const roles = keys.map((k) => {
            const open = new Map(by.get(k).map((r) => [r.week, r.open]))
            const last = newest(by.get(k))
            return { ...roleInfo(k), remote_share: last.remote_share, pay_p50: last.pay_usd_p50, open: rows.map((r) => open.get(r.week) ?? null) }
        })
        return { past: rows, pastRoles: roles, fieldLabels: Object.fromEntries(roles.map((r) => [r.field, fieldInfo(r.field).label])) }
    }

    // ── our own daily count
    const seriesOf = async (country, roles) => {
        const read = (name, cols, key) => fetchAll(() => table(name, cols)().eq('country', country).in('role', roles).order(key).order('role'))
        const [daily, weekly] = await Promise.all([read('market_day', DAY_COLS, 'day'), read('market_week', WEEK_COLS, 'week')])
        return { daily, weekly }
    }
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

    async function overview(country, scope) {
        const tech = scope === 'tech'
        const [total, old] = await Promise.all([nowRows(country, tech ? TECH_KEYS : ['*']), history(country, scope)])
        if (!total.length) {
            return tag(old.past.length ? { ready: true, basis: 'past', country, scope, run: null, ...old } : { ready: false, country })
        }
        const [rows, s, run] = await Promise.all([
            fetchAll(() => table('market_now', LIGHT)().eq('country', country).order('role')),
            seriesOf(country, tech ? TECH_KEYS : ['*']), runs(),
        ])
        const daily = tech ? combineDays(s.daily) : s.daily
        const weekly = tech ? combineWeeks(s.weekly) : s.weekly
        const of = (kind) => rows.filter((r) => r.kind === kind && (!tech || TECH_FIELDS.includes(r.field))).map(listed)
        return tag({
            ready: true, basis: 'own', country, scope, run: runInfo(run), all: tech ? combineNow(total, daily, { role: '*', label: 'All tech jobs' }) : light(total[0]),
            fields: of('field'), roles: of('role'), daily, weekly, ...(weekly.length < OWN_WEEKS ? old : { past: [], pastRoles: [] }),
        })
    }

    async function role(key, country) {
        const info = key.startsWith('field:') ? fieldInfo(key.slice(6)) : roleInfo(key)
        const [rows, by] = await Promise.all([allCountries(key), past(country)])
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
                applyable: isRole ? await applyCount(country, label) : null, daily: [], weekly: [], past: old,
            })
        }
        const countries = rows.filter((r) => r.open > 0).map((r) => r.country)
        const row = rows.find((r) => r.country === country)
        if (!row) return tag({ ready: true, found: false, country, countries, label: rows[0].label })
        const [s, run, applyable] = await Promise.all([seriesOf(country, [key]), runs(), row.kind === 'role' ? applyCount(country, row.label) : null])
        const field = row.kind === 'role' && fieldInfo(row.field)
        return tag({
            ready: true, found: true, basis: 'own', country, countries, run: runInfo(run), role: light(row),
            field: field ? { role: field.role, label: field.label } : null, applyable, ...s, past: s.weekly.length < OWN_WEEKS ? old : [],
        })
    }

    const service = {
        overview: (country, scope = 'all') => keep(`ov:${country}:${scope}`, () => overview(country, scope)),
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

    // "jobs we can apply to for you": the applier's own daily count for this role name; hidden when there is none
    async function applyCount(country, label) {
        return guard(async () => {
            const { data, error } = await db.from('aa_role_counts').select('n').eq('country', country).eq('role', label).maybeSingle()
            if (error) throw error
            return data ? Number(data.n) || 0 : null
        }, null)
    }
}
