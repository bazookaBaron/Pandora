/**
 * Company icons for the jobs and contacts pages.
 *
 *   createCompanyIcons()   slug -> { logo, domain } of crawler.company, held in memory and read again about once an hour in the
 *                          background. Requests only look in the map. No database or no rows: no icons, everything else works.
 *   withIcons(icons)       Express: puts companyLogo and companyDomain on every job of an answer.
 *   createIconRouter()     GET /api/company-icon/<domain>: the site's favicon, or an empty 204 when it has none (the page then
 *                          shows the letter; a 404 would fill the browser's console). Google answers an unknown
 *                          site with a picture of a globe and status 404; a browser shows that picture, so it is asked for here.
 */
import express from 'express'
import { companyLogoFields } from './companyLogo.js'
import { cleanDomain, ownSite } from './companySite.js'
import { fetchAll } from './market.js'

const HOUR = 3_600_000
const slugify = (s) => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

export function createCompanyIcons({ db, schema = process.env.JOBS_SCHEMA || 'crawler', every = HOUR, retry = 5 * 60_000, log = console } = {}) {
    let map = new Map()
    let busy = null
    let timer = null
    let stopped = false
    const read = async () => {
        const rows = await fetchAll(() => db.schema(schema).from('company').select('slug, icon_url, logo_url, domain, website')
            .or('icon_url.not.is.null,logo_url.not.is.null,domain.not.is.null,website.not.is.null').order('slug'))
        const next = new Map()
        for (const r of rows) {
            const { companyLogo: logo, companyDomain: domain } = companyLogoFields(r)
            if (r.slug && (logo || domain)) next.set(r.slug, { logo: logo || null, domain: domain || null })
        }
        if (next.size) map = next // an empty answer never wipes what we have
        return next.size
    }
    /** true = read. Never throws. */
    const refresh = () => (busy ||= read().then((n) => { log.log(`[icons] ${n} companies`); return true }, (e) => { log.warn('[icons] not read:', String(e?.message || e).slice(0, 200)); return false }).finally(() => { busy = null }))
    const loop = async () => {
        const ok = await refresh()
        if (stopped) return
        timer = setTimeout(loop, ok ? every : retry)
        timer.unref?.()
    }
    return { of: (slug) => map.get(slug) || null, refresh, start: () => { loop() }, stop: () => { stopped = true; clearTimeout(timer) } }
}

/** One job with its company's icon. Saved jobs have no slug: there the slug is made from the stored name. */
function jobIcon(icons, job) {
    if (!job || typeof job !== 'object' || typeof job.company !== 'string') return job
    const { own_site: own, ...out } = job
    const hit = icons?.of(job.company_slug || slugify(job.company))
    return { ...out, companyLogo: hit?.logo || null, companyDomain: hit?.domain || own || ownSite(job.url, { company: job.company, slug: job.company_slug }) }
}

/** Answers are kept and sent again, so they are copied, not changed. */
export function addIcons(icons, body) {
    if (!body || typeof body !== 'object') return body
    const out = { ...body }
    for (const k of ['jobs', 'close_matches', 'items']) if (Array.isArray(out[k])) out[k] = out[k].map((j) => jobIcon(icons, j))
    for (const k of ['job', 'item']) if (out[k]) out[k] = jobIcon(icons, out[k])
    return out
}
export const withIcons = (icons) => (_req, res, next) => {
    const json = res.json.bind(res)
    res.json = (body) => json(addIcons(icons, body))
    next()
}

const TYPES = /^image\/(png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon)\b/
const DAY = 86_400_000

export function createIconRouter({ fetch: get = fetch, limiter = (_q, _s, next) => next(), max = 4000, atOnce = 40, timeout = 4000, now = Date.now } = {}) {
    const router = express.Router()
    const kept = new Map() // domain -> { until, type, bytes } or { until } when the site has no icon
    const going = new Map()

    const ask = async (domain) => {
        const r = await get(`https://www.google.com/s2/favicons?sz=64&domain_url=${encodeURIComponent(`https://${domain}`)}`, { signal: AbortSignal.timeout(timeout) })
        if (r.status === 404) { await r.body?.cancel(); return null }
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        const type = r.headers.get('content-type') || ''
        const bytes = Buffer.from(await r.arrayBuffer())
        return TYPES.test(type) && bytes.length > 0 && bytes.length <= 200_000 ? { type, bytes } : null
    }
    // some sites answer only with www (hcltech.com), others only without
    const load = async (domain) => {
        const hit = await ask(domain) || (domain.startsWith('www.') ? null : await ask(`www.${domain}`))
        const entry = { until: now() + (hit ? 7 : 1) * DAY, ...hit }
        kept.delete(domain)
        if (kept.size >= max) kept.delete(kept.keys().next().value)
        kept.set(domain, entry)
        return entry
    }

    router.get('/:domain', limiter, async (req, res) => {
        const domain = cleanDomain(req.params.domain)
        res.set({ 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff' })
        if (!domain || domain !== req.params.domain) return res.set('Cache-Control', 'public, max-age=86400').status(404).end()
        let e = kept.get(domain)
        if (!e || e.until <= now()) {
            if (!going.has(domain) && going.size >= atOnce) return res.set('Cache-Control', 'no-store').status(503).end()
            if (!going.has(domain)) going.set(domain, load(domain).finally(() => going.delete(domain)))
            try { e = await going.get(domain) } catch { if (!e) return res.set('Cache-Control', 'no-store').status(502).end() } // an older copy is fine
        }
        if (!e.bytes) return res.set('Cache-Control', 'public, max-age=86400').status(204).end()
        res.set({ 'Cache-Control': 'public, max-age=604800', 'Content-Type': e.type }).send(e.bytes)
    })
    return router
}
