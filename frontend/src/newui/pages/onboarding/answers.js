// What a person answered, and which jobs that means. Pure; tested in test/newui-onboarding.test.mjs.
import catalog from '../../../../config/roleCatalog.json' with { type: 'json' }
import { groupOf, OFFICE_FIELDS } from '../../nav.js'
import { readState, writeState } from '../jobs/state.js'

export const MAX_ROLES = catalog.max_picks || 5
export const MAX_CITIES = 9
const byId = new Map(catalog.fields.map((f) => [f.id, f]))
export const fieldLabel = (id) => byId.get(id)?.label || ''
const TECH = (id) => groupOf(id) === 'tech'
/** Office, product and tech work first, then everything else in catalogue order. */
export const FIELD_GROUPS = [
    ['Office, product and tech', [...OFFICE_FIELDS.filter((id) => groupOf(id) === 'biz'), ...OFFICE_FIELDS.filter(TECH), ...OFFICE_FIELDS.filter((id) => !TECH(id) && groupOf(id) !== 'biz')].map((id) => byId.get(id)).filter(Boolean)],
    ['Other professions', catalog.fields.filter((f) => !OFFICE_FIELDS.includes(f.id))],
]

// ── steps ──
export const STEPS = [['work', 'Work'], ['experience', 'Experience'], ['places', 'Places'], ['resume', 'Resume']]
const OLD = { 1: 'work', 2: 'work', 3: 'work', 4: 'places', 5: 'resume' } // the numbers of the earlier pages, still linked from e-mails
/** The step an address names, or null. */
export const stepOf = (param) => OLD[param] || (STEPS.some(([id]) => id === param) ? param : null)
/** The first step still without an answer. Places always has one ("anywhere"), so it is the last place to come back to. */
export const openStep = (a) => (!a.roles.length || !a.field ? 'work' : !a.years ? 'experience' : 'places')

// ── answers ──
export const EMPTY = { roles: [], field: null, years: null, country: 'IN', cities: [], remote: true }
export const fromRow = (row, country = 'IN') => (row ? {
    roles: row.roles || [], field: row.field_id || null, years: row.years || null, country: row.country || country, cities: row.cities || [], remote: row.remote !== false,
} : { ...EMPTY, country })

const words = (s) => String(s || '').toLowerCase().split(/[^\p{L}\p{N}+#]+/u).filter((w) => w.length > 2)
const COMMON = new Set(['senior', 'junior', 'lead', 'manager', 'executive', 'officer', 'specialist', 'analyst', 'engineer', 'consultant', 'coordinator', 'associate', 'assistant', 'head', 'director', 'intern', 'trainee', 'and', 'the', 'for'])
/** Field of a job title. `near` wins when the title is listed in several fields. null = nothing known about it. */
export function fieldOfRole(role, near = null) {
    const k = String(role || '').trim().toLowerCase()
    const listed = catalog.fields.filter((f) => f.roles.some((r) => r.toLowerCase() === k))
    if (listed.length) return (listed.find((f) => f.id === near) || listed[0]).id
    let best = null; let most = 0
    for (const w of words(role).filter((x) => !COMMON.has(x))) for (const f of catalog.fields) {
        const n = f.roles.filter((r) => words(r).includes(w)).length
        if (n > most) { most = n; best = f.id }
    }
    return best
}
export const isListed = (role) => { const k = role.toLowerCase(); return catalog.fields.some((f) => f.roles.some((r) => r.toLowerCase() === k)) }

/** Adds or removes a title; the first title decides the field that is saved. */
export function toggleRole(a, role, near = null) {
    const has = a.roles.some((r) => r.toLowerCase() === role.toLowerCase())
    if (!has && a.roles.length >= MAX_ROLES) return a
    const roles = has ? a.roles.filter((r) => r.toLowerCase() !== role.toLowerCase()) : [...a.roles, role]
    return { ...a, roles, field: roles.length ? fieldOfRole(roles[0], roles.length === 1 && !has ? near : a.field) || (isListed(roles[0]) ? null : roles[0] === a.roles[0] ? a.field : null) : null }
}

export const YEARS = [['0', 'None', 'No experience yet'], ['1-2', '1–2', '1 to 2 years'], ['3-5', '3–5', '3 to 5 years'], ['6-9', '6–9', '6 to 9 years'], ['10+', '10+', '10 years or more']]
export const yearsText = (v) => YEARS.find(([id]) => id === v)?.[2] || ''
export function bandOf(years) {
    const n = Number(years)
    if (years === null || years === undefined || years === '' || !Number.isFinite(n) || n < 0) return null
    return n < 1 ? '0' : n < 3 ? '1-2' : n < 6 ? '3-5' : n < 10 ? '6-9' : '10+'
}
const LEVELS = { 0: ['entry'], '1-2': ['entry', 'mid'], '3-5': ['mid', 'senior'], '6-9': ['senior', 'lead', 'manager'], '10+': ['senior', 'lead', 'manager', 'director'] }
const LEVEL_WORDS = { 0: 'entry level', '1-2': 'entry and mid level', '3-5': 'mid and senior level', '6-9': 'senior, lead and manager', '10+': 'senior, lead, manager and director' }
export const levelWords = (v) => LEVEL_WORDS[v] || ''

// ── places ──
export const COUNTRIES = [['IN', 'India'], ['US', 'United States'], ['EU', 'Europe']]
export const countryName = (c) => COUNTRIES.find(([v]) => v === c)?.[1] || ''
/** Shown with no number when the list of jobs names too few cities, or cannot be reached. */
export const BIG_CITIES = {
    IN: ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai', 'Gurugram', 'Noida', 'Kolkata', 'Ahmedabad'],
    US: ['New York', 'San Francisco', 'Chicago', 'Austin', 'Seattle', 'Boston', 'Los Angeles', 'Atlanta'],
    EU: ['London', 'Berlin', 'Amsterdam', 'Dublin', 'Paris', 'Munich', 'Madrid', 'Warsaw'],
}
const ALIAS = { bangalore: 'Bengaluru', bombay: 'Mumbai', madras: 'Chennai', calcutta: 'Kolkata', gurgaon: 'Gurugram', 'new delhi': 'Delhi', vizag: 'Visakhapatnam', trivandrum: 'Thiruvananthapuram', cochin: 'Kochi', baroda: 'Vadodara', poona: 'Pune', mysore: 'Mysuru' }
export const cityName = (t) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return ALIAS[s.toLowerCase()] || s }
/** A city typed by hand that is in no list: what the API accepts. */
export const okCity = (t) => t.length >= 2 && t.length <= 60 && /^\p{L}[\p{L}\p{M} .'’()-]*$/u.test(t) && !/^(remote|anywhere)/i.test(t)
export const has = (list, v) => list.some((x) => x.toLowerCase() === v.toLowerCase())
export const toggleCity = (a, city) => (has(a.cities, city) ? { ...a, cities: a.cities.filter((c) => c.toLowerCase() !== city.toLowerCase()) } : a.cities.length >= MAX_CITIES ? a : { ...a, cities: [...a.cities, city] })
export const placesText = (a) => (a.cities.length ? a.cities.length > 2 ? `${a.cities[0]} and ${a.cities.length - 1} more cities` : a.cities.join(' and ') : countryName(a.country))

// ── the jobs these answers mean ──
export const roleSlug = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const few = (list) => (list.length > 2 ? `${list[0]} and ${list.length - 1} more` : list.join(' and '))
/**
 * Searches to try, the closest first: the titles, then their professions, then those anywhere in the country.
 * Adverts that do not state a level, a city or a work mode stay in: most say nothing, and leaving them out would hide good jobs.
 * citySlugs: { Pune: 'pune-in' }; a city without one has no jobs now and cannot be filtered on.
 */
export function plansFor(a, citySlugs = {}) {
    const country = a.country
    const level = a.years ? [...LEVELS[a.years], 'none'] : []
    const slugs = a.cities.map((c) => citySlugs[c]).filter(Boolean)
    const found = a.cities.filter((c) => citySlugs[c])
    const place = { country, ...(slugs.length ? { city: a.remote ? [...slugs, 'none'] : slugs } : {}), ...(a.remote ? {} : { mode: ['onsite', 'hybrid', 'none'] }) }
    const where = found.length ? placesText({ ...a, cities: found }) : countryName(country)
    if (!a.roles.length) return [{ id: 'all', what: '', where, filters: { ...place, level } }]
    const listed = a.roles.filter(isListed)
    const fields = [...new Set(a.roles.map((r, i) => (i === 0 && a.field) || fieldOfRole(r, a.field)).filter(Boolean))]
    const inFields = few(fields.map(fieldLabel))
    const out = [{ id: 'roles', what: listed.length ? few(listed) : a.roles[0], where, filters: { ...place, level, ...(listed.length ? { role: listed.map(roleSlug) } : { q: a.roles[0] }) } }]
    if (fields.length) {
        out.push({ id: 'fields', what: inFields, where, filters: { ...place, level, field: fields } })
        if (found.length) out.push({ id: 'wide', what: inFields, where: countryName(country), filters: { country, level, field: fields } })
    }
    return out
}
export const ENOUGH = 10
/** Tries the searches one by one until one has enough jobs; else the one with most. The places are only given up when they have no job at all. count: async filters -> number. */
export async function pickPlan(plans, count) {
    let best = null; let first = 0
    for (const plan of plans) {
        if (plan.id === 'wide' && best.total > 0) break
        const total = await count(plan.filters)
        if (!best) first = total
        if (!best || total > best.total) best = { ...plan, total }
        if (total >= ENOUGH) break
    }
    return { ...best, exact: first, exactWhat: plans[0].what }
}
/** The Jobs page with these filters on. */
export const jobsLink = (filters) => { const s = { ...readState(new URLSearchParams(), filters.country), ...filters }; return `/jobs?${writeState(s)}` }

// ── resume ──
/** What the resume says, in the words of this page. Only what was found. */
export function fromResume(parsed) {
    const p = parsed || {}
    const title = String(p.current_title || p.experience?.[0]?.title || '').replace(/\s+/g, ' ').trim()
    const k = title.toLowerCase()
    const known = catalog.fields.flatMap((f) => f.roles).find((r) => r.toLowerCase() === k)
    const place = String(p.location || '')
    const city = cityName(place.split(',')[0])
    const country = /india/i.test(place) ? 'IN' : Object.keys(BIG_CITIES).find((c) => has(BIG_CITIES[c], city))
    return {
        role: known || (title.length >= 2 && title.length <= 60 && /^[\p{L}\p{N}][\p{L}\p{N}\p{M} .,&+#/()'’-]*$/u.test(title) ? title : null),
        years: bandOf(p.total_experience_years),
        city: country && okCity(city) && !has(['India'], city) ? city : null, country: country || null,
    }
}
/** Fills what is still empty; never changes an answer. */
export function fillFrom(a, r) {
    let n = a
    if (!n.roles.length && r.role) n = toggleRole(n, r.role)
    if (!n.years && r.years) n = { ...n, years: r.years }
    if (!n.cities.length && r.city && (!a.years || n.country === r.country)) n = { ...n, country: r.country, cities: [r.city] }
    return n
}
