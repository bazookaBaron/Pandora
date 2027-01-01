// The market answers in the shape the charts read, the words around them, and the search. Pure; tested in test/newui-market.test.mjs.
import { COUNTRIES, MIN_POINTS, MIN_SAMPLE, addDays, count, finite, money as yearly } from '../../../../lib/marketMath.js'
import { groupOf, OFFICE_FIELDS } from '../../nav.js'

export const PLACE = { IN: 'India', US: 'the US', EU: 'Europe' }
export const TAB = { IN: 'India', US: 'US', EU: 'Europe' }
export const GROUP = { tech: 'Tech', biz: 'Business and office', sale: 'Sales and creative', care: 'Health and science', eng: 'Engineering and building', ops: 'Operations and logistics', serv: 'People and service' }
export const YEARS = [['0-2', '0 to 2'], ['3-5', '3 to 5'], ['6-9', '6 to 9'], ['10+', '10 or more']]
/** field -> short name, other words people search with */
const FIELD = {
    software: ['Software', 'developer programmer coder'], data_ai: ['Data and AI', 'analyst machine learning'], devops_it: ['Cloud and IT', 'devops network admin helpdesk'], security: ['Cyber security', 'infosec'],
    qa: ['Software testing', 'tester qa'], erp_crm: ['SAP and Salesforce', 'erp crm'], product_project: ['Product and projects', 'manager scrum'], operations: ['Operations and admin', 'office assistant'],
    consulting: ['Consulting', 'strategy'], finance: ['Finance', 'accounts accountant audit tax ca'], hr: ['HR', 'recruiter human resources'], legal: ['Legal and risk', 'lawyer compliance'], banking: ['Banking', 'insurance investment'],
    sales: ['Sales', 'business development'], marketing: ['Marketing', 'seo brand'], design: ['Design', 'designer ux graphic'], content: ['Writing and media', 'writer editor journalist'], retail: ['Retail', 'store shop cashier'],
    healthcare: ['Healthcare', 'nurse doctor hospital therapist'], pharma: ['Pharma and research', 'scientist biotech'], mechanical: ['Mechanical and factory', 'mechanic electrical manufacturing'],
    construction: ['Construction', 'civil architect real estate'], energy: ['Energy and safety', 'solar environment'], supply_chain: ['Supply chain', 'warehouse logistics buyer'], trades: ['Driving and services', 'driver delivery guard cleaner'],
    support: ['Customer support', 'call centre service bpo'], hospitality: ['Hotels and food', 'chef cook waiter hotel'], education: ['Teaching', 'teacher tutor trainer'], public: ['Public sector', 'government social work ngo'],
}
export const short = (f) => FIELD[f]?.[0] || f
export const isOffice = (f) => OFFICE_FIELDS.includes(f)

// ── words
export const nf = (n) => count(n, 'US')
export const pct = (a, b = 1) => { const v = (100 * a) / b; return `${v > 0 && v < 1 ? 'under 1' : Math.round(v)}%` }
export const many = (n, one, more = `${one}s`) => `${nf(n)} ${n === 1 ? one : more}`
export const are = (n) => `${nf(n)} ${n === 1 ? 'is' : 'are'}`
export const nth = (n) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th')
/** Small first letter inside a sentence, but not for HR or SAP. */
export const low = (s) => (/^(HR|SAP|IT)\b/.test(s) ? s : s[0].toLowerCase() + s.slice(1))
export const listed = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`)
export const money = (v, cur) => yearly(v, cur) || ''
/** -0.062 -> "−6%", one decimal under 10% */
export const signedPct = (v) => { const t = Math.abs(v * 100).toFixed(Math.abs(v) < 0.095 ? 1 : 0).replace('.0', ''); return `${t === '0' ? '' : v < 0 ? '−' : '+'}${t}%` }
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const day = (d, long) => { const [, m, n] = d.split('-').map(Number); return `${n} ${long ? MONTH[m - 1] : MONTH[m - 1].slice(0, 3)}` }
/** What the "new" count covers: we only know the days we counted ourselves. */
export const newWhen = (days) => (!days || days >= 7 ? 'this week' : days === 1 ? 'today' : `in ${days} days`)
export const slugOf = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

// ── weeks: the change since the first week of each unbroken run. Runs are never joined: between them the way of counting changed or a week is missing.
/** rows of market_past, or our own weeks when there is no older count -> [{ d, o, run, v }] or null */
export function history(past, weekly) {
    const old = past?.length >= MIN_POINTS
    const rows = old ? past : weekly?.length >= MIN_POINTS ? weekly : null
    if (!rows) return null
    let run = -1, before = null, base = 0, at = 1
    return rows.map((r) => {
        const fair = old ? null : Number(r.lfl) || null
        if (!before || addDays(before.week, 7) !== r.week || (old ? before.part !== r.part : !fair)) { run++; base = r.open; at = 1 } else if (!old) at *= fair
        before = r
        return { d: r.week, o: r.open, run, v: !finite(r.open) || !(base >= MIN_SAMPLE) ? null : old ? r.open / base - 1 : at - 1 }
    })
}
/** Change over the newest run, when it is long enough and both ends are big enough. */
export function change(pts) {
    const end = pts?.at(-1)
    const run = pts?.filter((p) => p.run === end.run) || []
    return run.length >= MIN_POINTS && end.v !== null && end.o >= MIN_SAMPLE ? { v: end.v, from: run[0].d, to: end.d } : null
}
/** The same weeks for one role of the list. */
export const roleHistory = (past, open) => history(past.map((w, i) => ({ ...w, open: open[i] })))

// ── one answer
/** What the charts need of one profession, role or of all jobs. Anything the API does not know is null. */
export function entity(row) {
    const s = row.stats || {}
    return {
        o: row.open, n: row.new7 ?? null, c: row.companies ?? null, top5: s.top5_share ?? null, pay: s.pay?.p50 && s.pay.p25 && s.pay.p75 ? s.pay : null,
        payN: s.pay?.n ?? null, companies: s.companies || [], cities: s.cities || [], ai: s.ai?.n >= MIN_SAMPLE ? s.ai : null,
        exp: s.exp?.bands?.length ? { n: s.exp.n, bands: YEARS.map(([k]) => s.exp.bands.find((b) => b.k === k)?.n || 0) } : null,
        skills: s.skills?.top?.length && s.skills.n >= MIN_SAMPLE ? s.skills : null, groups: s.groups?.length ? s.groups : null,
    }
}
/** field -> its roles added up, per week; null in a week without any of them */
function fieldWeeks(rows) {
    const out = new Map()
    for (const r of rows) {
        const sum = out.get(r.field) || r.open.map(() => null)
        out.set(r.field, r.open.map((n, i) => (n === null ? sum[i] : (sum[i] || 0) + n)))
    }
    return out
}
export function view(d) {
    if (!d?.ready) return null
    const own = d.basis === 'own'
    const last = d.past?.at(-1)
    const open = new Map((d.pastRoles || []).map((r) => [r.role, r.open]))
    const rows = own ? d.roles : d.pastRoles.map((r) => ({ ...r, open: r.open.at(-1) || 0 }))
    const roles = rows.filter((r) => r.open > 0).map((r) => ({ k: r.role, l: r.label, f: r.field, o: r.open, n: r.new7 ?? null, c: r.companies ?? null, pay: r.pay_p50 ? money(r.pay_p50, r.pay_cur || 'USD') : null, g: open.has(r.role) ? change(roleHistory(d.past, open.get(r.role)))?.v ?? null : null })).sort((a, b) => b.o - a.o)
    const sums = new Map()
    for (const r of roles) sums.set(r.f, (sums.get(r.f) || 0) + r.o)
    const fields = (own ? d.fields.map((f) => ({ k: f.field, l: f.label, o: f.open, n: f.new7 ?? null, c: f.companies ?? null })) : [...sums].map(([k, o]) => ({ k, l: d.fieldLabels?.[k] || short(k), o, n: null, c: null }))).filter((f) => f.o > 0).sort((a, b) => b.o - a.o)
    return {
        country: d.country, run: d.run, sample: !!d.sample, week: own ? null : last?.week, all: own ? entity(d.all) : entity({ open: last?.open || 0, new7: last?.new }), when: own ? newWhen(d.run?.days) : 'that week',
        fields, roles, past: d.past || [], open, sums: fieldWeeks(d.pastRoles || []), weeks: history(d.past, d.weekly),
    }
}
/** "45% tech, 35% corporate, 5% product and design": shares of all open jobs, or null for rows counted before these groups existed. */
export function makeUp(e) {
    const of = (k) => e.groups?.find((g) => g.k === k)?.n || 0
    const list = [['tech', 'tech'], ['corporate', 'corporate'], ['product_design', 'product and design']].filter(([k]) => of(k) >= e.o * 0.005)
    return list.length ? list.map(([k, l]) => `${pct(of(k), e.o)} ${l}`).join(', ') : null
}
/** A short line while a good part of the jobs has no profession yet; null once nearly all have one. */
export function coverage(v) {
    const sorted = v.fields.reduce((a, f) => a + f.o, 0)
    return !v.week && sorted < v.all.o * 0.9 ? `${nf(sorted)} of ${nf(v.all.o)} jobs are sorted by profession so far.` : null
}

// ── search
const hits = (q, name, more = '') => {
    const s = name.toLowerCase()
    return s.startsWith(q) ? 3 : s.split(/[ ,/-]+/).some((w) => w.startsWith(q)) ? 2 : more.split(' ').some((w) => w.startsWith(q)) ? 1.5 : q.length > 2 && s.includes(q) ? 1 : 0
}
const officeFirst = (a, b) => isOffice(b.f) - isOffice(a.f) || b.n - a.n
/** Options of the search box. Empty words: every profession, tech and office ones first. */
export function find(q, { fields, roles, all }) {
    q = q.trim().toLowerCase()
    const F = fields.map((f) => ({ f: f.k, l: f.l, n: f.o }))
    if (!q) return [{ all: true, l: 'All professions', n: all.o }, ...F.sort(officeFirst)]
    const top = (list, max) => list.filter((o) => o.s).sort((a, b) => Math.min(b.s, 2) - Math.min(a.s, 2) || b.n - a.n).slice(0, max)
    return [...top(F.map((o) => ({ ...o, s: hits(q, `${o.l} ${short(o.f)}`, FIELD[o.f]?.[1]) })), 3), ...top(roles.map((r) => ({ r: r.k, f: r.f, l: r.l, n: r.o, s: hits(q, r.l) })), 7)]
}

/** Country to start with: the address, the last visit, the account, then where the clock says the person is. */
export function startCountry({ asked, last, own, zone }) {
    const ok = (c) => (COUNTRIES.includes(c) ? c : null)
    return ok(asked) || ok(last) || ok(own) || (/^(America|US)\//.test(zone || '') ? 'US' : /^Europe\//.test(zone || '') ? 'EU' : 'IN')
}
export const hue = (f) => (f ? `var(--g-${groupOf(f)})` : undefined)
