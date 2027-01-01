// What the Contacts page shows, kept in the address, and how contacts and jobs are put together. Pure; tested in test/newui-contacts.test.mjs.
import catalog from '../../../../config/roleCatalog.json' with { type: 'json' }

export const REGIONS = [['IN', 'India'], ['US', 'US'], ['EU', 'Europe'], ['ALL', 'All']]
/** The 20 professions of the contacts, as in lib/leads.js. */
export const FIELDS = {
    software: 'Software', data_ai: 'Data and AI', devops_cloud: 'DevOps and cloud', it_support: 'IT support', qa: 'QA and testing', security: 'Security', hardware: 'Hardware', product: 'Product',
    design: 'Design', sales: 'Sales', marketing: 'Marketing', finance: 'Finance', hr: 'HR', legal: 'Legal', operations: 'Operations', customer_support: 'Customer support', admin: 'Administration',
    healthcare: 'Healthcare', science_research: 'Science and research', manufacturing: 'Manufacturing',
}
export const TYPES = { shared: 'Shared mailbox', recruiter: 'Recruiter', hr: 'HR', hr_head: 'Head of HR', campus: 'Campus hiring', other: 'Other contact' }
export const SORTS = { jobs: 'Most open jobs', contacts: 'Most contacts', name: 'Name, A to Z' }
// The jobs have 29 professions. Only those that mean the same are matched (FROM_MARKET in lib/leads.js).
const SAME = { devops_it: ['devops_cloud', 'it_support'], product_project: ['product'], banking: ['finance'], support: ['customer_support'], supply_chain: ['operations'], pharma: ['science_research'], mechanical: ['manufacturing'] }
export const contactFields = (jobField) => (Object.hasOwn(FIELDS, jobField ?? '') ? [jobField] : SAME[jobField] || [])
const LOOKS_LIKE = { devops_cloud: 'devops_it', it_support: 'devops_it', hardware: 'mechanical', product: 'product_project', customer_support: 'support', admin: 'operations', science_research: 'pharma', manufacturing: 'mechanical' }
/** The profession whose colour and sign a contact field takes. */
export const signField = (id) => LOOKS_LIKE[id] || id
export const ROLES = [...new Set(catalog.fields.flatMap((f) => f.roles))].sort((a, b) => a.localeCompare(b))

// ── address ──
const text = (v) => (v || '').trim().replace(/\s+/g, ' ').slice(0, 80)
export const ZERO = { field: '', role: '', type: '', company: '', at: '', open: false }
export function readState(p, region = 'IN') {
    const c = p.get('country')
    return {
        country: REGIONS.some(([v]) => v === c) ? c : region, field: Object.hasOwn(FIELDS, p.get('field') || '') ? p.get('field') : '', role: text(p.get('role')), type: Object.hasOwn(TYPES, p.get('type') || '') ? p.get('type') : '',
        company: text(p.get('company')), at: /^[^\s\p{C}]{1,120}$/u.test(p.get('at') || '') ? p.get('at') : '', open: p.get('open') === '1', sort: Object.hasOwn(SORTS, p.get('sort') || '') ? p.get('sort') : 'jobs',
    }
}
/** `at` is one exact company; `company` is then its name for the search box. */
export function writeState(s) {
    const p = new URLSearchParams({ country: s.country })
    for (const k of ['field', 'role', 'type', 'company', 'at']) if (s[k]) p.set(k, s[k])
    if (s.open) p.set('open', '1')
    if (s.sort !== 'jobs') p.set('sort', s.sort)
    return p
}
export const apiFilters = (s) => ({ country: s.country === 'ALL' ? '' : s.country, field: s.field, role: s.role, type: s.type, ...(s.at ? { company_slug: s.at } : { company: s.company }), open: s.open ? '1' : '' })
export const FILTERS = [['field', 'Profession'], ['role', 'Role'], ['type', 'Contact type']]
export const labelOf = (s, id) => ({ field: FIELDS[s.field], role: s.role, type: TYPES[s.type] })[id]
export const isNarrow = (s) => !!(s.field || s.role || s.type || s.company || s.open)

// ── search box ──
const words = (t) => ` ${t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`
/** Words of `label` that start with the typed text. */
export const hits = (label, q) => words(label).includes(words(q))
/** Professions, roles, companies for the typed text; the last one searches the text in company names. */
export function suggestions(q, companies = []) {
    const t = text(q)
    if (!t) return []
    return [
        ...Object.entries(FIELDS).filter(([, l]) => hits(l, t)).slice(0, 2).map(([v, label]) => ({ kind: 'field', v, label, note: 'Profession' })),
        ...ROLES.filter((r) => hits(r, t)).sort((a, b) => words(b).startsWith(words(t)) - words(a).startsWith(words(t))).slice(0, 4).map((label) => ({ kind: 'role', v: label, label, note: 'Role' })),
        ...companies.slice(0, 5).map((c) => ({ kind: 'at', v: c.id, label: c.label, note: 'Company' })),
        { kind: 'company', v: t, label: `Companies with “${t}” in the name`, note: '' },
    ]
}
export function choose(s, o) {
    if (o.kind === 'at') return { ...s, at: o.v, company: text(o.label) }
    if (o.kind === 'company') return { ...s, at: '', company: o.v }
    return { ...s, [o.kind]: o.v, at: '', company: '' }
}

// ── an open company ──
/**
 * jobs: cards of /api/jobs/search, contacts: rows of /api/leads, hiring: [{ id, label, n }] of the company.
 * Only a contact whose own fields are known is put at a position. Everyone else is listed for the whole company, without a claim.
 */
export function positions({ jobs = [], contacts = [], hiring = [] }) {
    const own = (c) => !c.shared && c.fields_basis === 'contact' && c.fields.length > 0
    const named = contacts.filter(own)
    const groups = new Map()
    for (const j of jobs) {
        const title = j.role?.label || j.title
        if (!groups.has(title)) groups.set(title, { key: title, title, field: j.field?.value || null, jobs: [], who: [] })
        const g = groups.get(title)
        g.jobs.push(j)
        g.field ||= j.field?.value || null
    }
    const placed = new Set()
    for (const g of groups.values()) {
        const f = contactFields(g.field)
        g.who = named.filter((c) => c.fields.some((x) => f.includes(x.id)))
        g.who.forEach((c) => placed.add(c.id))
    }
    // professions without a listed job: the ones somebody hires for, and all of them when no job could be listed
    const left = named.filter((c) => !placed.has(c.id))
    const more = new Map()
    const count = new Map(hiring.map((h) => [h.id, h.n]))
    for (const c of left) {
        const key = c.fields.map((x) => x.id).join()
        if (!more.has(key)) more.set(key, { key, title: c.fields.map((x) => x.label).join(', '), field: signField(c.fields[0].id), jobs: [], who: [], n: c.fields.reduce((n, x) => n + (count.get(x.id) || 0), 0), ids: c.fields.map((x) => x.id) })
        more.get(key).who.push(c)
    }
    if (!jobs.length) for (const h of hiring) if (![...more.values()].some((m) => m.ids.includes(h.id))) more.set(h.id, { key: h.id, title: h.label, field: signField(h.id), jobs: [], who: [], n: h.n, ids: [h.id] })
    return {
        everyone: contacts.filter((c) => !own(c)),
        positions: [...[...groups.values()].sort((a, b) => (b.who.length > 0) - (a.who.length > 0)), ...[...more.values()].sort((a, b) => b.n - a.n)],
    }
}

/** Pay of the open professions first, then the rest by name. Each: { ...pay, text, guess }; text says "about" for an estimate. */
export function payRows(pay = [], hiring = [], payText) {
    const at = new Map(hiring.map((h, i) => [h.id, i]))
    return pay.map((p) => ({ ...p, guess: p.kind === 'estimate', text: payText({ min: p.low, max: p.high, currency: p.currency }) })).filter((p) => p.text && p.label)
        .map((p) => (p.guess ? { ...p, text: `About ${p.text}` } : p)).sort((a, b) => (at.get(a.field) ?? 99) - (at.get(b.field) ?? 99) || a.field_label.localeCompare(b.field_label))
}

export const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`
/** "Shared mailbox, 2 people" */
export const kinds = ({ contacts, shared }) => [shared && (shared === 1 ? 'Shared mailbox' : `${shared} shared mailboxes`), contacts > shared && plural(contacts - shared, 'person', 'people')].filter(Boolean).join(', ')
/** Midnight UTC in the reader's own time, when the daily limit starts again: "5:30 am". */
export const resetTime = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
/** "20 Dec" */
export const dateText = (d) => (d ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '')
export function mailto({ email, name, company, job, me }) {
    const subject = job ? `${job}${me ? `, ${me}` : ''}` : `Jobs at ${company}`
    const body = `Hello${name ? ` ${name.replace(/^([^,]+),\s*(.+)$/, '$2').split(' ')[0]}` : ''},\n\nI would like to ask about ${job ? `the ${job} job` : 'open jobs'} at ${company}.\n\nThank you${me ? `,\n${me}` : ''}`
    return `mailto:${encodeURIComponent(email).replace('%40', '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}

/** Professions of the jobs that mean the same as a contact profession; [] when there is none. */
export const jobFields = (field) => catalog.fields.map((f) => f.id).filter((id) => contactFields(id).includes(field))
/** One company in Jobs, with this job open when one is given. */
export function jobsLink(slug, country, job) {
    const region = country !== 'ALL' ? country : job ? (['US', 'IN'].includes(job.country) ? job.country : 'EU') : null
    return `/jobs?${new URLSearchParams({ ...(region ? { country: region } : {}), company: slug, ...(job ? { job: job.key } : {}) })}`
}
