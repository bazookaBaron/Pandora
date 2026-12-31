/**
 * Public market totals, mounted at /api/market. Off until MARKET_ENABLED=1.
 *
 *   GET /overview?country=US|IN|EU&scope=all|tech   run facts, the total, fields, roles (no stats), daily and weekly series
 *                 &field=<id>                      the same for one field of the catalogue (scope is not used then)
 *                 &view=compact                    a small answer: ten roles, companies and cities, short series
 *   GET /suggest?q=&country=&limit=                 roles, fields and companies by name, with their open jobs
 *   GET /role/:slug?country=           one role or field:<id>: today's facts, series, its field, other countries
 *
 * basis: 'past' = only the older weekly count exists yet; 'own' = our daily count. { ready: false } = the tables are missing or empty. Errors never carry database details.
 */
import express from 'express'
import { compact, marketEnabled } from '../lib/market.js'
import { fieldInfo } from '../lib/marketCatalog.js'
import { COUNTRIES, SCOPES, isRoleKey } from '../lib/marketMath.js'

const fail = (res, status, code, message) => res.status(status).json({ error: { code, message } })

export function createMarketRouter({ service, env = process.env, limiter }) {
    const router = express.Router()
    router.use((_req, res, next) => (marketEnabled(env) ? next() : fail(res, 404, 'not_enabled', 'The market pages are not available.')))
    if (limiter) router.use(limiter)

    const handle = (fn) => async (req, res) => {
        const country = req.query.country === undefined ? 'US' : req.query.country
        if (typeof country !== 'string' || !COUNTRIES.includes(country)) return fail(res, 400, 'invalid_input', 'Choose US, IN or EU.')
        try {
            await fn(req, res, country)
        } catch (e) {
            console.error('[market]', String((e && e.message) || e).slice(0, 300))
            fail(res, 500, 'failed', 'The market numbers did not load. Try again.')
        }
    }
    const send = (res, body) => res.set('Cache-Control', 'public, max-age=300, s-maxage=600').json(body)

    router.get('/overview', handle(async (req, res, country) => {
        const scope = req.query.scope === undefined ? 'all' : req.query.scope
        if (typeof scope !== 'string' || !SCOPES.includes(scope)) return fail(res, 400, 'invalid_input', 'Choose all or tech.')
        const { field, view } = req.query
        if (field !== undefined && (typeof field !== 'string' || !fieldInfo(field))) return fail(res, 400, 'invalid_input', 'That is not a field.')
        if (view !== undefined && view !== 'compact' && view !== 'full') return fail(res, 400, 'invalid_input', 'Choose compact or full.')
        const out = await service.overview(country, scope, field)
        send(res, view === 'compact' ? compact(out) : out)
    }))
    router.get('/suggest', handle(async (req, res, country) => {
        const { q = '', limit = '6' } = req.query
        if (typeof q !== 'string' || q.length > 60 || typeof limit !== 'string' || !/^([1-9]|1\d|20)$/.test(limit)) return fail(res, 400, 'invalid_input', 'Search with up to 60 characters.')
        // one letter matches everything
        if (q.trim().length < 2) return send(res, { ready: true, country, roles: [], fields: [], companies: [] })
        send(res, await service.suggest(q.trim(), country, Number(limit)))
    }))
    router.get('/role/:slug', handle(async (req, res, country) => {
        if (!isRoleKey(req.params.slug)) return fail(res, 400, 'invalid_input', 'That is not a role name.')
        const out = await service.role(req.params.slug, country)
        if (out.ready && !out.found && !out.countries.length) return fail(res, 404, 'not_found', 'We have no numbers for this role.')
        send(res, out)
    }))
    return router
}
