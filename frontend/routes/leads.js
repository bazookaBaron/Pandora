/**
 * Hiring contacts, mounted at /api/leads. Signed-in users only. Off until LEADS_ENABLED=1.
 *
 *   GET  /?field=&role=&company=&country=US|IN|EU&type=&open=1|0&page=&limit=   contacts, without any address
 *   GET  /companies?(the same filters)&sort=jobs|contacts|name                  one row per company with its counts
 *   GET  /facets?(the same filters)                                            how many contacts each choice gives
 *   POST /:id/reveal                                                           one address; LEADS_DAILY_REVEALS a day (10)
 *
 * company is a part of the name; company_slug is exactly one company.
 * There is no export and no way to ask for several addresses at once. Errors never carry database details.
 */
import express from 'express'
import { COMPANY_SORTS, LEAD_COUNTRIES, TYPES, familiesOf, leadsEnabled, leadsMissing } from '../lib/leads.js'

const fail = (res, status, code, message, more = {}) => res.status(status).json({ error: { code, message }, ...more })
const TEXT = 80

/** Query -> filters, or a sentence that says what is wrong. */
function read(q) {
    for (const [k, v] of Object.entries(q)) if (typeof v !== 'string') return `Send ${k.slice(0, 20)} once.`
    const f = {}
    for (const k of ['role', 'company']) {
        const v = (q[k] || '').trim().replace(/\s+/g, ' ')
        if (v.length > TEXT) return `Use at most ${TEXT} characters.`
        if (v) f[k] = v
    }
    if (f.company) f.company = f.company.replace(/^=+\s*/, '') || undefined // '=' means an exact company in the database
    if (q.company_slug) { if (!/^[^\s\p{C}]{1,120}$/u.test(q.company_slug)) return 'That is not a company.'; f.company_slug = q.company_slug }
    if (q.field) { if (!familiesOf(q.field)) return 'We have no contacts for this field.'; f.field = q.field }
    if (q.country) { if (!LEAD_COUNTRIES.includes(q.country)) return 'Choose US, IN or EU.'; f.country = q.country }
    if (q.type) { if (!Object.hasOwn(TYPES, q.type)) return 'That is not a contact type.'; f.type = q.type }
    if (q.open) { if (!['1', '0'].includes(q.open)) return 'Use open=1 or open=0.'; f.open = q.open === '1' }
    return f
}
const int = (v, dflt, max) => (v === undefined || v === '' ? dflt : /^\d{1,5}$/.test(v) && +v >= 1 && +v <= max ? +v : null)

export function createLeadsRouter({ service, auth, limiter, env = process.env }) {
    const router = express.Router()
    router.use((_req, res, next) => {
        res.set('Cache-Control', 'private, no-store')
        return leadsEnabled(env) ? next() : fail(res, 404, 'not_enabled', 'Contacts are not available yet.')
    })
    router.use(auth)
    if (limiter) router.use(limiter)

    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res)
        } catch (e) {
            console.error('[leads]', String(e?.code || ''), String((e && e.message) || e).slice(0, 200))
            if (leadsMissing(e)) return fail(res, 503, 'not_ready', 'Contacts are not ready yet.')
            fail(res, 500, 'failed', 'The contacts did not load. Try again.')
        }
    }

    router.get('/', handle(async (req, res) => {
        const f = read(req.query)
        if (typeof f === 'string') return fail(res, 400, 'invalid_input', f)
        const page = int(req.query.page, 1, 10_000); const limit = int(req.query.limit, 20, 50)
        if (!page || !limit) return fail(res, 400, 'invalid_input', 'Use a page from 1 and a limit from 1 to 50.')
        res.json(await service.list(req.user.id, f, page, limit))
    }))
    router.get('/companies', handle(async (req, res) => {
        const f = read(req.query)
        if (typeof f === 'string') return fail(res, 400, 'invalid_input', f)
        const page = int(req.query.page, 1, 10_000); const limit = int(req.query.limit, 30, 50); const sort = req.query.sort || 'jobs'
        if (!page || !limit || !COMPANY_SORTS.includes(sort)) return fail(res, 400, 'invalid_input', 'Use a page from 1, a limit from 1 to 50, and sort by jobs, contacts or name.')
        res.json(await service.companies(req.user.id, f, sort, page, limit))
    }))
    router.get('/facets', handle(async (req, res) => {
        const f = read(req.query)
        if (typeof f === 'string') return fail(res, 400, 'invalid_input', f)
        res.json(await service.facets(f))
    }))
    router.post('/:id/reveal', handle(async (req, res) => {
        if (!/^[1-9]\d{0,14}$/.test(req.params.id)) return fail(res, 400, 'invalid_input', 'That is not a contact.')
        const { status, ...out } = await service.reveal(req.user.id, Number(req.params.id))
        if (status === 'not_found') return fail(res, 404, 'not_found', 'This contact is not available.', out)
        if (status === 'limit') return fail(res, 429, 'daily_limit', `You have opened ${out.reveals.limit} contacts today. You can open more tomorrow (UTC).`, out)
        res.json(out)
    }))
    return router
}
