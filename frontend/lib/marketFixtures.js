/**
 * Generated sample market for a local preview (MARKET_FIXTURES=1, refused in production; see fixturesAllowed).
 * The numbers are invented and the pages say "Sample data". Includes the awkward cases: missing days, no pay in India,
 * a role only in the US and tiny roles.
 */
import { CATALOG } from './autoapply/roleCatalog.js'
import { addDays } from './marketMath.js'

// the crawler's slug rule
const slug = (s) => s.toLowerCase().replace('c++', 'cpp').replace('.net', 'dotnet').replace('node.js', 'nodejs').replaceAll('&', '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
const LAST = '2026-12-27'
const DAYS = 18
const GAPS = new Set([5, 11])
const SIZE = { US: 1, IN: 0.45, EU: 0.6 }
const CUR = { US: 'USD', IN: 'INR', EU: 'EUR' }
const PAY = { US: 1, IN: 0, EU: 0.6 }
const CITIES = { US: ['New York', 'San Francisco', 'Seattle', 'Austin', 'Boston', 'Chicago'], IN: ['Bengaluru', 'Hyderabad', 'Pune', 'Gurugram', 'Mumbai', 'Chennai'], EU: ['London', 'Berlin', 'Paris', 'Amsterdam', 'Dublin', 'Madrid'] }
const SKILLS = ['Python', 'SQL', 'AWS', 'Java', 'Excel', 'Kubernetes', 'React', 'Communication', 'Docker', 'TypeScript', 'Salesforce', 'Power BI', 'Terraform', 'Spark', 'Git', 'Figma']
const COMPANIES = ['Northwind', 'Contoso', 'Initech', 'Globex', 'Umbrella', 'Hooli', 'Acme Robotics', 'Stark Industries', 'Wayne Enterprises', 'Soylent', 'Massive Dynamic', 'Vandelay', 'Tyrell', 'Cyberdyne', 'Pied Piper', 'Wonka']

export function marketFixtureTables() {
    let seed = 7
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    const int = (a, b) => Math.round(a + rnd() * (b - a))
    const t = { market_run: [], market_day: [], market_week: [], market_now: [], market_past: [], aa_role_counts: [] }
    for (let i = 0; i < DAYS; i++) {
        if (GAPS.has(i)) continue
        t.market_run.push({ day: addDays(LAST, i - DAYS + 1), built_at: `${addDays(LAST, i - DAYS + 1)}T08:00:00Z`, boards_answered: 12400 + i * 5, boards_both: 12100, jobs: 141000 + i * 120, unmapped: 38000, desc_known: 98000, pay_known: 21000, level_unknown: 92000 })
    }
    const fields = CATALOG.fields.slice(0, 16)
    const roles = fields.flatMap((f, fi) => f.roles.slice(0, fi < 2 ? 9 : 4).map((r) => ({ label: r, field: f.id })))
    const seen = new Set()
    const list = roles.filter((r) => !seen.has(r.label) && seen.add(r.label))

    function add(country, role, label, field, kind, open, trend) {
        if (open < 5) return
        const change30 = trend
        const step = Math.pow(1 + trend, 1 / (DAYS - 1))
        let prev = null
        for (let i = 0; i < DAYS; i++) {
            if (GAPS.has(i)) continue
            const v = Math.max(1, Math.round(open / Math.pow(step, DAYS - 1 - i)))
            t.market_day.push({ day: addDays(LAST, i - DAYS + 1), country, role, open: v, new: Math.round(v * (0.03 + rnd() * 0.03)), closed: Math.round(v * (0.02 + rnd() * 0.03)), companies: Math.max(1, Math.round(v / 6)), remote: Math.round(v * 0.2), lfl_now: v, lfl_prev: prev ?? v })
            prev = v
        }
        const weeks = ['2026-12-07', '2026-12-14', '2026-12-21']
        weeks.forEach((week, i) => t.market_week.push({ week, country, role, days: 7, open: Math.round(open * (1 - trend * (2 - i) / 3)), new: Math.round(open * 0.2), closed: Math.round(open * 0.18), companies: Math.round(open / 6), remote: Math.round(open * 0.2), lfl: 1 + trend / 3 }))

        // the older count: larger here, one blank week, then fewer jobs because they were counted differently
        if (kind !== 'field') {
            ['2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09', null, '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21'].forEach((week, i) => {
                if (!week) return
                const late = i > 5
                const v = Math.round(open * (late ? 2.6 : 3.3) * (1 + Math.sin(i * 1.7 + open) * 0.03 - i * 0.008))
                const text = i !== 6
                t.market_past.push({ week, country, role, days: 7, open: v, new: Math.round(v * (0.12 + rnd() * 0.06)), remote_share: text ? (late ? 0.09 : 0.12) + rnd() * 0.02 : null, pay_usd_p50: text && kind === 'role' && country === 'US' && open > 300 ? 118000 + (late ? -9000 : 0) + Math.round(rnd() * 4) * 1000 : null, part: late ? 2 : 1 })
            })
        }

        const n = Math.round(open * 0.7)
        const base = Math.round((70 + rnd() * 90) * 1000 * PAY[country])
        const hasPay = base > 0 && open >= 60
        const pay = hasPay ? { cur: CUR[country], n: int(40, 400), companies: int(12, 90), p25: Math.round(base * 0.8), p50: base, p75: Math.round(base * 1.3), by_exp: [['0-2', 0.72], ['3-5', 0.95], ['6-9', 1.2], ['10+', 1.45]].map(([k, m]) => ({ k, n: int(30, 90), p25: Math.round(base * m * 0.85), p50: Math.round(base * m), p75: Math.round(base * m * 1.2) })) } : undefined
        const split = (keys, weights) => keys.map((k, i) => ({ k, n: Math.round(open * weights[i]) }))
        const companies = [...COMPANIES].sort(() => rnd() - 0.5).map((name, i) => ({ slug: slug(name), name, n: Math.max(1, Math.round(open * 0.06 / (1 + i * 0.35))) })).sort((a, b) => b.n - a.n)
        const stats = {
            levels: split(['entry', 'mid', 'senior', 'lead', 'unknown'], [0.08, 0.14, 0.18, 0.06, 0.54]),
            exp: { n: Math.round(n * 0.5), median: int(2, 6), bands: split(['0-2', '3-5', '6-9', '10+'], [0.12, 0.24, 0.1, 0.04]) },
            modes: { remote: Math.round(open * 0.18), hybrid: Math.round(open * 0.25), onsite: Math.round(open * 0.4), unknown: Math.round(open * 0.17) },
            types: { full_time: Math.round(open * 0.75), part_time: Math.round(open * 0.03), contract: Math.round(open * 0.08), internship: Math.round(open * 0.04), unknown: Math.round(open * 0.1) },
            skills: { n, top: [...SKILLS].sort(() => rnd() - 0.5).slice(0, 15).map((k, i) => ({ k, n: Math.round(n * 0.62 / (1 + i * 0.22)), ...(kind === 'role' && hasPay && i < 6 ? { pay_p50: Math.round(base * (0.92 + rnd() * 0.3)), pay_n: int(30, 120) } : {}) })) },
            cities: CITIES[country].map((k, i) => ({ k, n: Math.max(1, Math.round(open * 0.22 / (1 + i * 0.6))) })),
            companies: companies.slice(0, 15),
            new_companies: { n: int(2, 20), top: companies.slice(8, 13) },
            titles: [label, `Senior ${label}`, `${label} II`, `Junior ${label}`, `Lead ${label}`].map((k, i) => ({ k, n: Math.max(1, Math.round(open * 0.3 / (1 + i))) })),
            ...(pay ? { pay } : {}),
            fresh: { known: Math.round(open * 0.9), d1: Math.round(open * 0.07), d3: Math.round(open * 0.22), d7: Math.round(open * 0.48) },
            weekdays: [0.17, 0.23, 0.2, 0.18, 0.15, 0.04, 0.03].map((w) => Math.round(open * w)),
            top5_share: 0.12 + rnd() * 0.3,
            visa: { n, yes: Math.round(n * 0.06), no: Math.round(n * 0.14) },
            degree: { n, required: Math.round(n * 0.52) },
            ai: { n, yes: Math.round(n * 0.19) },
            ...(kind === 'role' ? { related: list.filter((r) => r.field === field && r.label !== label).slice(0, 6).map((r) => ({ role: slug(r.label), label: r.label })) } : {}),
        }
        t.market_now.push({ country, role, label, field, kind, day: LAST, open, new7: Math.round(open * 0.21), closed7: Math.round(open * 0.17), companies: Math.max(1, Math.round(open / 6)), change30, remote_share: 0.18, entry_share: 0.24, pay_cur: pay ? CUR[country] : null, pay_p50: pay ? pay.p50 : null, pay_n: pay ? pay.n : null, stats })
    }

    for (const country of ['US', 'IN', 'EU']) {
        const size = SIZE[country]
        add(country, '*', 'All jobs', null, 'all', Math.round(92000 * size), 0.031)
        for (const f of fields) add(country, `field:${f.id}`, f.label, f.id, 'field', Math.round(int(900, 12000) * size), (rnd() - 0.45) * 0.14)
        list.forEach((r, i) => {
            const onlyUs = r.label === 'Staff Software Engineer'
            if (onlyUs && country !== 'US') return
            const tiny = r.label === 'Blockchain Developer' || (i % 17 === 9 && r.label !== 'Data Analyst')
            const open = tiny ? int(8, 25) : Math.round(int(r.label === 'Data Analyst' ? 900 : 60, 2400) * size)
            add(country, slug(r.label), r.label, r.field, 'role', open, (rnd() - 0.45) * 0.3)
            if (open > 40) t.aa_role_counts.push({ country, role: r.label, n: Math.round(open * 0.6), updated_at: `${LAST}T08:00:00Z` })
        })
    }
    return t
}

/** The few query calls lib/market.js makes, over arrays. Rows are capped at 1,000 a call like the real API. */
export function memoryDb(tables, cap = 1000) {
    return {
        from(name) {
            const filters = []
            const orders = []
            let cols = null
            let from = 0
            let size = cap
            let single = false
            const run = () => {
                if (!tables[name]) return { data: null, error: { code: 'PGRST205', message: `Could not find the table 'public.${name}'` } }
                let rows = tables[name].filter((r) => filters.every((f) => f(r)))
                rows = [...rows].sort((a, b) => { for (const c of orders) { if (a[c] !== b[c]) return a[c] > b[c] ? 1 : -1 } return 0 }).slice(from, from + Math.min(size, cap))
                if (cols) rows = rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]])))
                return { data: single ? rows[0] || null : structuredClone(rows), error: null }
            }
            const q = {
                select(c) { if (c && c !== '*') cols = c.split(','); return q },
                eq(c, v) { filters.push((r) => r[c] === v); return q },
                gte(c, v) { filters.push((r) => r[c] >= v); return q },
                order(c) { orders.push(c); return q },
                limit(n) { size = n; return q },
                range(a, b) { from = a; size = b - a + 1; return q },
                maybeSingle() { single = true; return q },
                then(ok, no) { return Promise.resolve().then(run).then(ok, no) },
            }
            return q
        },
    }
}
