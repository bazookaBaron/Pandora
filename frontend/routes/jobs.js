/**
 * All crawled jobs, mounted at /api/jobs. Off until JOBS_SEARCH_ENABLED=1 and the file is loaded (lib/jobsIndex.js).
 *
 *   GET    /search?q=&country=&group=&field=&role=&city=&company=&mode=&level=&type=&posted=&pay=1&auto_apply=1&sort=newest|best|office&first=<field>&cursor=   25 jobs
 *   GET    /facets?<same filters>          { total, facets: { country: [{ value, label, count }], ... } }
 *   GET    /facets?<same>&only=company&find=acm    search inside one long filter list
 *   GET    /suggest?q=                     up to 8 roles, fields, companies, cities, countries
 *   GET    /saved                          the user's saved jobs (sign-in)
 *   GET    /:key                           one job, the only answer with the advert's address
 *   POST | DELETE /:key/save               save or remove (sign-in)
 *
 * group: tech, product_design, corporate, other. sort=office puts the field `first`, then tech, product and corporate jobs, before the others.
 * country, group, field, role, city, company, mode, level and type take several values: a,b or the name repeated. 'none' = not stated.
 * Errors: { error: { code, message } }. 503 'loading' = the server started and is still fetching the file.
 */
import express from 'express'
import { fetchAll, missingTable } from '../lib/market.js'
import { companyNames } from '../lib/companyName.js'
import { withIcons } from '../lib/companyIcons.js'
import { cached } from '../lib/microCache.js'
import { jobsEnabled, jobsIndexFromEnv } from '../lib/jobsIndex.js'
import { KEY_RE, MULTI, PAGES_GUEST, PAGES_MEMBER, cleanText, decodeCursor, encodeCursor, parseFilters, parseFirst, parseSort } from '../lib/jobsQuery.js'
import { ipKey, makeLimiter } from '../lib/rateKeys.js'
import { optionalAuth as realOptionalAuth, requireAuth as realRequireAuth } from '../lib/requireAuth.js'
import { supabaseAdmin } from '../lib/supabaseAdmin.js'

const LIST_MS = 10 * 60_000
const COUNT_MS = 60 * 60_000
const SAVED_MAX = 200
const KEEP_CLOSED_DAYS = 90
const OPENS = { guest: 100, member: 500 } // different jobs opened per person and day
const PEOPLE_MAX = 20_000
const WARM = ['', 'software engineer', 'nurse', 'sales', 'accountant', 'driver', 'marketing', 'teacher', 'remote', 'data analyst']
const LIMITS = { all: 400, search: 60, facets: 120, suggest: 240, job: 60, write: 30 } // per minute

const fail = (res, status, code, message, extra) => res.status(status).json({ error: { code, message }, ...extra })
const tooMany = { error: { code: 'rate_limited', message: 'Too many requests. Wait a minute and try again.' } }

/** Counts the different jobs each person opened today. Lives in this process only. */
export function createOpenCounter({ limits = OPENS, now = () => new Date(), max = PEOPLE_MAX } = {}) {
    let day = ''
    let people = new Map()
    return (person, key, member) => {
        const today = now().toISOString().slice(0, 10)
        if (today !== day) { day = today; people = new Map() }
        let seen = people.get(person)
        if (!seen) {
            if (people.size >= max) people.delete(people.keys().next().value)
            people.set(person, (seen = new Set()))
        }
        if (seen.has(key)) return true
        if (seen.size >= (member ? limits.member : limits.guest)) return false
        seen.add(key)
        return true
    }
}

/** After a new file: saved jobs that left it are marked closed, ones that came back are open again, old closed ones are removed. */
export async function markSavedJobs(db, ask, now = Date.now()) {
    let rows
    try {
        rows = await fetchAll(() => db.from('saved_jobs').select('user_id, key, closed_at').order('user_id').order('key'))
    } catch (e) { if (missingTable(e)) return null; throw e }
    const keys = [...new Set(rows.map((r) => r.key))]
    const open = new Set()
    for (let i = 0; i < keys.length; i += 1000) for (const k of await ask(keys.slice(i, i + 1000))) open.add(k)
    const gone = [...new Set(rows.filter((r) => !r.closed_at && !open.has(r.key)).map((r) => r.key))]
    const back = [...new Set(rows.filter((r) => r.closed_at && open.has(r.key)).map((r) => r.key))]
    const write = async (list, closed_at) => {
        for (let i = 0; i < list.length; i += 200) {
            const { error } = await db.from('saved_jobs').update({ closed_at }).in('key', list.slice(i, i + 200))
            if (error) throw error
        }
    }
    await write(gone, new Date(now).toISOString())
    await write(back, null)
    const { error } = await db.from('saved_jobs').delete().lt('closed_at', new Date(now - KEEP_CLOSED_DAYS * 86_400_000).toISOString())
    if (error) throw error
    return { closed: gone.length, reopened: back.length }
}

export function createJobsRouter({ index, enabled = () => jobsEnabled(), db = supabaseAdmin, optionalAuth = realOptionalAuth, requireAuth = realRequireAuth, limits = LIMITS, mayOpen = createOpenCounter(), icons = null }) {
    const router = express.Router()
    const limit = (max, keyGenerator) => makeLimiter({ windowMs: 60_000, max, message: tooMany, ...(keyGenerator ? { keyGenerator } : {}) })

    router.use((_req, res, next) => {
        res.set('X-Robots-Tag', 'noindex')
        if (!enabled() || !index) return fail(res, 404, 'not_enabled', 'Job search is not available.')
        next()
    })
    router.use(limit(limits.all, ipKey), companyNames, withIcons(icons))

    /** The live file, or a 503 answer. */
    const live = (res) => {
        const now = index.current()
        if (!now) { res.set({ 'Retry-After': '15', 'Cache-Control': 'no-store' }); fail(res, 503, 'loading', 'Loading jobs, a moment.') }
        return now
    }
    /** A switch or a restarted thread in this very moment is tried once more on the other thread of the file now in use. */
    const ask = async (op, args, lane) => {
        try { return await index.current().reader.call(op, args, lane) } catch (e) {
            if (e?.code !== 'unavailable') throw e
            return index.current().reader.call(op, args, 1 - lane)
        }
    }
    const handle = (fn) => async (req, res) => {
        try { await fn(req, res) } catch (e) {
            res.set('Cache-Control', 'no-store')
            if (e?.status === 400) return fail(res, 400, e.code, e.message)
            if (['busy', 'unavailable', 'timeout'].includes(e?.code)) return fail(res.set('Retry-After', '5'), 503, 'busy', 'Search is busy. Try again in a moment.')
            if (missingTable(e)) return fail(res, 503, 'not_ready', 'Saving jobs is not available yet.')
            console.error('[jobs]', String((e && e.message) || e).slice(0, 300))
            fail(res, 500, 'failed', 'The jobs did not load. Try again.')
        }
    }
    const mayCache = (req, res, seconds) => { res.vary('Authorization'); res.set('Cache-Control', `${req.user ? 'private' : 'public'}, max-age=${seconds}`) }

    // keyed by the file's checksum: a new file clears old answers by itself
    const search = (sha, f, sort, page, first) => cached(`jobs-search:${sha}:${JSON.stringify([f, sort, page, first])}`, LIST_MS, () => ask('search', { ...f, sort, page, first }, 0))
    const facets = (sha, f, only, find) => cached(`jobs-facets:${sha}:${JSON.stringify([f, only, find])}`, COUNT_MS, () => ask('facets', { ...f, only, find }, 1))

    router.get('/search', optionalAuth, limit(limits.search), handle(async (req, res) => {
        const f = parseFilters(req.query)
        const sort = parseSort(req.query, f)
        const first = parseFirst(req.query, sort)
        const cursor = decodeCursor(req.query.cursor)
        const now = live(res)
        if (!now) return
        const restarted = !!cursor && cursor.version !== now.version // a new file: pages of the old one would skip or repeat jobs
        const page = cursor && !restarted ? cursor.page : 1
        const pages = req.user ? PAGES_MEMBER : PAGES_GUEST
        if (page > pages) return fail(res, 403, req.user ? 'page_limit' : 'sign_in', req.user ? 'That is the end of this list. Use the filters to see other jobs.' : 'Sign in to see more jobs.')
        const { more, ...out } = await search(now.sha, f, sort, page, first)
        const end = more && page >= pages
        mayCache(req, res, 60)
        res.json({ ...out, total_is_exact: true, sort, page, restarted, next: more && !end ? encodeCursor(now.version, page + 1) : null, more_needs: end ? (req.user ? 'filters' : 'sign_in') : null })
    }))

    router.get('/facets', optionalAuth, limit(limits.facets), handle(async (req, res) => {
        const f = parseFilters(req.query)
        const only = req.query.only || null
        if (only && !MULTI.includes(only)) return fail(res, 400, 'invalid_input', `only must be one of ${MULTI.join(', ')}.`)
        const find = only ? cleanText(req.query.find) || null : null
        const now = live(res)
        if (!now) return
        const out = await facets(now.sha, f, only, find)
        mayCache(req, res, 60)
        res.json(out)
    }))

    router.get('/suggest', limit(limits.suggest, ipKey), handle(async (req, res) => {
        const q = cleanText(req.query.q)
        const now = live(res)
        if (!now) return
        const out = await cached(`jobs-suggest:${now.sha}:${q}`, COUNT_MS, () => ask('suggest', { q }, 1))
        res.set('Cache-Control', 'public, max-age=300').json(out)
    }))

    const person = (req) => (req.user ? `u:${req.user.id}` : ipKey(req))
    const keyOf = (req, res) => (KEY_RE.test(req.params.key) ? req.params.key : void fail(res, 404, 'not_found', 'There is no such job.'))
    const tooManyOpened = (res) => fail(res, 429, 'daily_limit', 'You opened a lot of jobs today. Come back tomorrow.')

    router.get('/saved', requireAuth, limit(limits.job), handle(async (req, res) => {
        const { data, error } = await db.from('saved_jobs').select('key, url, title, company, location, country, saved_at, closed_at').eq('user_id', req.user.id).order('saved_at', { ascending: false }).limit(SAVED_MAX)
        if (error) throw error
        res.set('Cache-Control', 'private, no-store').json({ jobs: data || [], limit: SAVED_MAX })
    }))

    router.get('/:key', optionalAuth, limit(limits.job), handle(async (req, res) => {
        const key = keyOf(req, res)
        if (!key || !live(res)) return
        const job = await ask('job', { key }, 0)
        if (!job) return fail(res.set('Cache-Control', 'no-store'), 404, 'closed', 'This job is closed.')
        if (!mayOpen(person(req), job.key, !!req.user)) return tooManyOpened(res.set('Cache-Control', 'no-store'))
        res.vary('Authorization')
        res.set('Cache-Control', 'private, max-age=60').json({ version: index.current().version, job })
    }))

    router.post('/:key/save', requireAuth, limit(limits.write), handle(async (req, res) => {
        const key = keyOf(req, res)
        if (!key || !live(res)) return
        const job = await ask('job', { key }, 0)
        if (!job || !job.url) return fail(res, 404, 'closed', 'This job is closed.')
        if (!mayOpen(person(req), job.key, true)) return tooManyOpened(res)
        const mine = await db.from('saved_jobs').select('key').eq('user_id', req.user.id).limit(SAVED_MAX + 1)
        if (mine.error) throw mine.error
        const had = (mine.data || []).some((r) => r.key === job.key)
        if (!had && (mine.data || []).length >= SAVED_MAX) return fail(res, 409, 'saved_limit', `You can save up to ${SAVED_MAX} jobs. Remove one first.`)
        if (!had) {
            const { error } = await db.from('saved_jobs').insert({ user_id: req.user.id, key: job.key, url: job.url, title: job.title.slice(0, 500), company: job.company, location: job.location, country: job.country })
            if (error && error.code !== '23505') throw error // 23505: saved twice at the same moment
        }
        res.json({ key: job.key, saved: true })
    }))

    router.delete('/:key/save', requireAuth, limit(limits.write), handle(async (req, res) => {
        const key = keyOf(req, res)
        if (!key) return
        const { error } = await db.from('saved_jobs').delete().eq('user_id', req.user.id).eq('key', key)
        if (error) throw error
        res.json({ key, saved: false })
    }))

    /** The most common answers are ready before anyone asks. */
    async function warm(now) {
        for (const q of WARM) await search(now.sha, q ? { q } : {}, q ? 'best' : 'newest', 1)
        for (const f of [{}, { country: ['US'] }, { country: ['IN'] }, { country: ['EU'] }]) { await search(now.sha, f, 'office', 1); await facets(now.sha, f, null, null) }
    }
    return { router, warm }
}

/** Everything server.js needs. With the feature off, the package missing or the file missing, the site runs as before. */
export function createJobsSection({ env = process.env, db = supabaseAdmin, log = console, icons = null } = {}) {
    const index = jobsIndexFromEnv(env, log)
    const { router, warm } = createJobsRouter({ index, db, icons, enabled: () => jobsEnabled(env) })
    index?.onSwitch(warm)
    if (env.SUPABASE_SERVICE_ROLE_KEY && !env.JOBS_SEARCH_FILE) {
        index?.onSwitch(async (now) => {
            const n = await markSavedJobs(db, (keys) => now.reader.call('open', { keys }, 1))
            if (n) log.log(`[jobs] saved jobs: ${n.closed} closed, ${n.reopened} open again`)
        })
    }
    return { router, index, start: () => { index?.start().catch((e) => log.error('[jobs] not started:', String((e && e.message) || e).slice(0, 200))) } }
}
