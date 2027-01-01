// What the Jobs page is showing, kept in the address. Pure; tested in test/newui-jobs.test.mjs.
import { OFFICE_FIELDS } from '../../nav.js'
import catalog from '../../../../config/roleCatalog.json' with { type: 'json' }

export const REGIONS = [['IN', 'India'], ['US', 'US'], ['EU', 'Europe']]
export const TECH_FIELDS = catalog.fields.filter((f) => f.tech).map((f) => f.id)
/** Everything else, and jobs whose profession is not known. */
export const OTHER_FIELDS = [...catalog.fields.map((f) => f.id).filter((id) => !OFFICE_FIELDS.includes(id)), 'none']

/** bar: has its own button in the desktop bar; the others are in "All filters". find: the API can search inside it. */
export const FILTERS = [
    { id: 'field', name: 'Profession', multi: true, find: 'Find a profession', bar: true },
    { id: 'city', name: 'Place', multi: true, find: 'Find a city', bar: true },
    { id: 'level', name: 'Experience', multi: true, bar: true },
    { id: 'posted', name: 'Posted', bar: true },
    { id: 'mode', name: 'Work mode', multi: true, bar: true },
    { id: 'pay', name: 'Pay' },
    { id: 'type', name: 'Job type', multi: true },
    { id: 'role', name: 'Job title', multi: true, find: 'Find a job title' },
    { id: 'company', name: 'Company', multi: true, find: 'Find a company' },
]
const MULTI = FILTERS.filter((f) => f.multi).map((f) => f.id)
export const filterOf = (id) => FILTERS.find((f) => f.id === id)
const SORTS = { office: 'Tech and office jobs first', newest: 'Newest first', best: 'Best match first' }
const VALUE = /^[a-z0-9][a-z0-9_-]{0,99}$/i

/** Where the visitor probably looks for work, before they chose. */
export function guessRegion(zone) {
    if (/^(Asia\/(Kolkata|Calcutta))$/.test(zone || '')) return 'IN'
    if (/^(America|US)\//.test(zone || '')) return 'US'
    if (/^Europe\//.test(zone || '')) return 'EU'
    return 'IN'
}

export function readState(params, region = 'IN') {
    const s = { country: REGIONS.some(([v]) => v === params.get('country')) ? params.get('country') : region, q: (params.get('q') || '').slice(0, 100) }
    for (const id of MULTI) s[id] = [...new Set((params.get(id) || '').split(',').filter((v) => VALUE.test(v)))].slice(0, 20)
    s.posted = ['24h', '3d', '7d'].includes(params.get('posted')) ? params.get('posted') : ''
    s.pay = params.get('pay') === '1'
    s.auto_apply = params.get('auto_apply') === '1'
    s.saved = params.get('saved') === '1'
    s.sort = params.get('sort') || ''
    return s
}
export function writeState(s) {
    const p = new URLSearchParams({ country: s.country })
    if (s.q.trim()) p.set('q', s.q.trim())
    for (const id of MULTI) if (s[id].length) p.set(id, s[id].join(','))
    if (s.posted) p.set('posted', s.posted)
    for (const id of ['pay', 'auto_apply', 'saved']) if (s[id]) p.set(id, '1')
    if (s.sort && s.sort !== sortsFor(s)[0][0]) p.set('sort', s.sort)
    return p
}

export const isOn = (s, id) => (Array.isArray(s[id]) ? s[id].length > 0 : !!s[id])
export const clearOne = (s, id) => ({ ...s, [id]: Array.isArray(s[id]) ? [] : typeof s[id] === 'boolean' ? false : '' })
export const clearAll = (s) => readState(new URLSearchParams({ country: s.country }))
/** Filters that are on, in the order of FILTERS. */
export const onFilters = (s) => FILTERS.filter((f) => isOn(s, f.id)).map((f) => f.id)
export const toggleValue = (s, id, value) => (Array.isArray(s[id])
    ? { ...s, [id]: s[id].includes(value) ? s[id].filter((v) => v !== value) : [...s[id], value].slice(-20) }
    : { ...s, [id]: id === 'pay' ? value === '1' : value })

/** The sorts the API can do here, the default first. [[value, label]] */
export function sortsFor(s, scope = 'all') {
    const ids = s.q.trim() ? ['best', 'newest'] : s.field.length || s.role.length || s.company.length || scope === 'tech' ? ['newest'] : ['office', 'newest']
    return ids.map((v) => [v, SORTS[v]])
}
export const sortOf = (s, scope) => { const list = sortsFor(s, scope).map(([v]) => v); return list.includes(s.sort) ? s.sort : list[0] }

/** What the API is asked. In the Tech view a list with no profession, title or company chosen holds tech jobs only. */
export function apiFilters(s, scope = 'all') {
    const { country, q, field, city, level, mode, type, role, company, posted, pay, auto_apply } = s
    const tech = scope === 'tech' && !field.length && !role.length && !company.length
    return { country, q: q.trim(), field: tech ? TECH_FIELDS : field, city, level, mode, type, role, company, posted, pay, auto_apply }
}

/**
 * The lists to read one after the other. The API sorts by date or match only, so "tech and office jobs first" is two lists.
 * When it can put a group of professions first by itself, make this one list again.
 */
export function listsFor(s, scope = 'all') {
    const f = apiFilters(s, scope)
    const sort = sortOf(s, scope)
    return sort === 'office' ? [[{ ...f, field: OFFICE_FIELDS }, 'newest'], [{ ...f, field: OTHER_FIELDS }, 'newest']] : [[f, sort]]
}
