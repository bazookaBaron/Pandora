/**
 * Hiring contacts for signed-in users (sql/80_leads.sql). Server only. All rules about who may be shown (removals, people in
 * EU countries, unknown countries) and the daily limit are in the database functions; this file only translates.
 */
import { CATALOG } from './autoapply/roleCatalog.js'
import { companyName } from './companyName.js'
import { missingTable } from './market.js'

export const leadsEnabled = (env = process.env) => env.LEADS_ENABLED === '1'
/** People in EU countries: off until the owner has legal advice. */
export const euPersonal = (env = process.env) => env.LEADS_EU_PERSONAL === '1'
export function dailyReveals(env = process.env) {
    const n = Number(env.LEADS_DAILY_REVEALS)
    return env.LEADS_DAILY_REVEALS && Number.isInteger(n) && n >= 0 && n <= 1000 ? n : 10
}

export const LEAD_COUNTRIES = ['US', 'IN', 'EU']
export const COMPANY_SORTS = ['jobs', 'contacts', 'name']
export const TYPES = { shared: 'Shared mailbox', recruiter: 'Recruiter', hr: 'HR', hr_head: 'Head of HR', campus: 'Campus hiring', other: 'Other contact' }
export const FIELDS = {
    software: 'Software', data_ai: 'Data and AI', devops_cloud: 'DevOps and cloud', it_support: 'IT support', qa: 'QA and testing', security: 'Security', hardware: 'Hardware', product: 'Product',
    design: 'Design', sales: 'Sales', marketing: 'Marketing', finance: 'Finance', hr: 'HR', legal: 'Legal', operations: 'Operations', customer_support: 'Customer support', admin: 'Administration',
    healthcare: 'Healthcare', science_research: 'Science and research', manufacturing: 'Manufacturing',
}
// The market pages have 29 fields, the contacts 20. Only fields that mean the same are translated.
const FROM_MARKET = { devops_it: ['devops_cloud', 'it_support'], product_project: ['product'], banking: ['finance'], support: ['customer_support'], supply_chain: ['operations'], pharma: ['science_research'], mechanical: ['manufacturing'] }
export const familiesOf = (field) => (Object.hasOwn(FIELDS, field) ? [field] : Object.hasOwn(FROM_MARKET, field) ? FROM_MARKET[field] : null)

const SOURCE = { lca: 'US visa filings (public)', website: "The company's website", advert: 'A job advert' }
// Pay of a company and profession, a year. label says where it comes from and is always shown with it: kind 'estimate' is not a figure of this company.
const payOf = (p) => (p && FIELDS[p.field] && p.label ? { field: p.field, field_label: FIELDS[p.field], country: p.country, currency: p.currency, low: p.low, typical: p.typical, high: p.high, period: 'year', kind: p.kind, is_range: p.is_range, samples: p.samples, label: p.label, as_of: p.as_of } : null)

const ROLES = CATALOG.fields.flatMap((f) => f.roles.map((r) => ({ words: r.toLowerCase(), field: f.id })))
/** The contact fields a typed role belongs to; null when it is not clear (then only contact titles are searched). */
export function familiesOfRole(q) {
    const text = q.toLowerCase()
    const same = ROLES.filter((r) => r.words === text)
    const words = text.split(/\s+/)
    const hits = same.length ? same : ROLES.filter((r) => words.every((w) => r.words.includes(w)))
    const fields = [...new Set(hits.map((r) => r.field))]
    if (!fields.length || fields.length > 2) return null
    const out = [...new Set(fields.flatMap((f) => familiesOf(f) || []))]
    return out.length ? out : null
}

const option = (labels) => ({ k, n }) => ({ id: k, label: labels[k] || k, n })

export function createLeadsService({ db, env = process.env, icons = null }) {
    const call = async (name, args) => {
        const { data, error } = await db.rpc(name, args)
        if (error) throw error
        return data
    }
    const filters = (f) => ({
        p_eu_personal: euPersonal(env), p_families: f.field ? familiesOf(f.field) : null, p_role: f.role || null, p_role_families: f.role ? familiesOfRole(f.role) : null,
        p_company: f.company_slug ? `=${f.company_slug}` : f.company || null, p_country: f.country || null, p_type: f.type || null, p_open: f.open ?? null,
    })
    const quota = (used) => ({ limit: dailyReveals(env), used, remaining: Math.max(0, dailyReveals(env) - used) })
    const companyOf = ({ slug, name, logo }) => ({ slug, name: companyName(name, slug), logo: logo || icons?.of(slug)?.logo || null, domain: icons?.of(slug)?.domain || null })
    // named one by one, so a column added in the database cannot leak by itself
    const shape = (r) => ({
        id: r.id, type: r.type, type_label: TYPES[r.type] || TYPES.other, shared: r.shared, name: r.name || null, title: r.title || null,
        company: companyOf(r.company),
        fields: r.fields.filter((k) => FIELDS[k]).map((k) => ({ id: k, label: FIELDS[k] })), fields_basis: r.fields_basis || null, country: r.country || null, country_basis: r.country_basis || null, open_jobs: r.open_jobs,
        has_email: r.has_email, email_hint: r.email_hint || null, has_linkedin: r.has_linkedin, source: r.source, source_label: SOURCE[r.source] || 'Public source', seen_at: r.seen_at || null,
        matched: r.matched || null, revealed: r.revealed,
        pay: payOf(r.pay),
    })

    return {
        async list(user, f, page, limit) {
            const [out, used] = await Promise.all([
                call('lead_list', { p_user: user, ...filters(f), p_limit: limit, p_offset: (page - 1) * limit }), call('lead_reveals_today', { p_user: user }),
            ])
            return { page, limit, total: out.total, pages: Math.ceil(out.total / limit), reveals: quota(used || 0), rows: out.rows.map(shape) }
        },
        /** One row per company; the numbers are of the contacts and jobs that fit the filters. */
        async companies(user, f, sort, page, limit) {
            const [out, used] = await Promise.all([call('lead_companies', { ...filters(f), p_sort: sort, p_limit: limit, p_offset: (page - 1) * limit }), call('lead_reveals_today', { p_user: user })])
            return {
                page, limit, total: out.total, pages: Math.ceil(out.total / limit), contacts: out.contacts, reveals: quota(used || 0),
                rows: out.rows.map((r) => ({
                    company: companyOf(r), contacts: r.contacts, shared: r.shared, open_jobs: r.open_jobs,
                    hiring: r.hiring.filter(({ k }) => FIELDS[k]).map(option(FIELDS)), pay: (r.pay || []).map(payOf).filter(Boolean),
                })),
            }
        },
        async facets(f) {
            const x = await call('lead_facets', filters(f))
            return {
                total: x.total, field: x.field.filter(({ k }) => FIELDS[k]).map(option(FIELDS)), type: x.type.map(option(TYPES)),
                country: x.country.map(({ k, n }) => ({ id: k || 'unknown', label: { US: 'United States', IN: 'India', EU: 'Europe' }[k] || 'Not known', n })),
                has_open_jobs: x.open_jobs, company: x.company.map(({ k, name, n }) => ({ id: k, label: companyName(name, k), n })),
            }
        },
        async reveal(user, id) {
            const x = await call('lead_reveal', { p_user: user, p_contact: id, p_limit: dailyReveals(env), p_eu_personal: euPersonal(env) })
            const c = x.contact
            return {
                status: x.status, reveals: quota(x.used),
                ...(c ? { contact: { id: c.id, name: c.name || null, title: c.title || null, email: c.email || null, linkedin_url: c.linkedin_url || null, source: c.source, source_label: SOURCE[c.source] || 'Public source', source_url: c.source_url || null, seen_at: c.seen_at || null } } : {}),
            }
        },
    }
}

/** The migration is not applied yet. */
export const leadsMissing = (e) => missingTable(e) || e?.code === 'PGRST202' || e?.code === '42883'
