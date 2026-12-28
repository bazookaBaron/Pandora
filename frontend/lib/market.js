/**
 * Reads the market_* totals (sql/78_market_analytics.sql, sql/79_market_past.sql) for the /market pages. Server only.
 * Missing tables or no rows = "not ready". Every list is read page by page, so the 1,000 row limit cuts nothing.
 */
import { cached } from './microCache.js'
import { ENOUGH_JOBS, isRoleKey } from './marketMath.js'

const TTL_MS = 10 * 60_000
const LIGHT = 'role,label,field,kind,day,open,new7,closed7,companies,change30,remote_share,entry_share,pay_cur,pay_p50,pay_n'
const DAY_COLS = 'day,open,new,closed,companies,remote,lfl_now,lfl_prev'
const WEEK_COLS = 'week,days,open,new,closed,companies,remote,lfl'
const PAST_COLS = 'week,open,new,remote_share,pay_usd_p50,part'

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
const light = (r) => ({ ...r, change30: num(r.change30), remote_share: num(r.remote_share), entry_share: num(r.entry_share) })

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
    const table = (name, cols) => () => db.from(name).select(cols)
    const series = async (country, role) => {
        const [daily, weekly, past] = await Promise.all([
            fetchAll(() => table('market_day', DAY_COLS)().eq('country', country).eq('role', role).order('day')),
            fetchAll(() => table('market_week', WEEK_COLS)().eq('country', country).eq('role', role).order('week')),
            // the older count; it may not be there yet, or not any more
            guard(() => fetchAll(() => table('market_past', PAST_COLS)().eq('country', country).eq('role', role).order('week')), []),
        ])
        return { daily, weekly, past }
    }
    const runs = () => cached(`${ns}:runs`, TTL_MS, () => fetchAll(() => table('market_run', '*')().order('day')))
    const one = async (country, role) => {
        const { data, error } = await db.from('market_now').select('*').eq('country', country).eq('role', role).maybeSingle()
        if (error) throw error
        return data ? light(data) : null
    }
    const allCountries = (role) => fetchAll(() => table('market_now', '*')().eq('role', role).order('country'))
    const anyRow = async () => {
        const { data, error } = await db.from('market_now').select('role').limit(1)
        if (error) throw error
        return !!data?.length
    }
    const guard = async (fn, fallback) => {
        try { return await fn() } catch (e) { if (missingTable(e)) return fallback; throw e }
    }
    const tag = (o) => (sample ? { ...o, sample: true } : o)

    return {
        overview: (country) => cached(`${ns}:ov:${country}`, TTL_MS, () => guard(async () => {
            const all = await one(country, '*')
            if (!all) return tag({ ready: false, country })
            const [rows, s, run] = await Promise.all([
                fetchAll(() => table('market_now', LIGHT)().eq('country', country).order('role')),
                series(country, '*'), runs(),
            ])
            const of = (kind) => rows.filter((r) => r.kind === kind).map(light)
            return tag({ ready: true, country, run: runInfo(run), all, fields: of('field'), roles: of('role'), ...s })
        }, tag({ ready: false, country }))),

        role: (slug, country) => cached(`${ns}:role:${country}:${slug}`, TTL_MS, () => guard(async () => {
            const rows = await allCountries(slug)
            if (!rows.length) return tag(await anyRow() ? { ready: true, found: false, country, countries: [] } : { ready: false, country })
            const countries = rows.filter((r) => r.open > 0).map((r) => r.country)
            const row = rows.find((r) => r.country === country)
            if (!row) return tag({ ready: true, found: false, country, countries, label: rows[0].label })
            const [s, run, field, applyable] = await Promise.all([
                series(country, slug), runs(),
                row.kind === 'role' && row.field ? one(country, `field:${row.field}`) : null,
                row.kind === 'role' ? applyCount(country, row.label) : null,
            ])
            return tag({
                ready: true, found: true, country, countries, run: runInfo(run), role: light(row),
                field: field && { role: field.role, label: field.label, open: field.open }, applyable, ...s,
            })
        }, tag({ ready: false, country }))),

        /** For the page head: the role's name and its largest market. null = no such role (or nothing collected). */
        head: (slug) => cached(`${ns}:head:${slug}`, TTL_MS, () => guard(async () => {
            if (slug !== '*' && !isRoleKey(slug)) return null
            const rows = await allCountries(slug)
            if (!rows.length) return null
            const top = rows.reduce((a, r) => (r.open > a.open ? r : a))
            return { label: top.label, country: top.country, open: top.open }
        }, null)),

        /** Roles with enough open jobs in some country, for the sitemap. */
        indexable: () => cached(`${ns}:sitemap`, TTL_MS, () => guard(async () => {
            const rows = await fetchAll(() => table('market_now', 'role,country,open')().eq('kind', 'role').gte('open', ENOUGH_JOBS).order('role').order('country'))
            return [...new Set(rows.map((r) => r.role))].filter(isRoleKey)
        }, [])),
    }

    // "jobs we can apply to for you": the applier's own daily count for this role name; hidden when there is none
    async function applyCount(country, label) {
        try {
            const { data, error } = await db.from('aa_role_counts').select('n').eq('country', country).eq('role', label).maybeSingle()
            if (error) throw error
            return data ? Number(data.n) || 0 : null
        } catch (e) {
            if (missingTable(e)) return null
            throw e
        }
    }
}
