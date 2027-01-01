// The jobs search end to end on made-up files: real worker threads, download, switch, bad files, limits, saved jobs.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { after, test } from 'node:test'
import { Worker } from 'node:worker_threads'
import { gzipSync } from 'node:zlib'
import express from 'express'
import { createFakeDb } from './fixtures/fakeSupabase.mjs'
import { keyOf, manyJobs, writeJobsFile } from './fixtures/jobsFile.mjs'
import { MANIFEST, createJobsIndex, githubSource, jobsIndexFromEnv, shrunk } from '../lib/jobsIndex.js'
import { createJobsRouter, createJobsSection, createOpenCounter, markSavedJobs } from '../routes/jobs.js'

const root = mkdtempSync(path.join(tmpdir(), 'jobs-test-'))
const quiet = { log() {}, warn() {}, error() {} }
const closers = []
after(async () => { for (const c of closers) await c(); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) })

const V1 = '20261230T1709Z'
const V2 = '20261231T1709Z'
const END = Date.parse('2026-12-30T17:09:00Z') / 1000
const hours = (h) => END - h * 3600
const small = [
    { title: 'Registered Nurse', company: 'Example Health', city: 'Dallas', country: 'US', role: 'registered-nurse', mode: 'onsite', type: 'full_time', level: 'mid', posted: hours(2), pay: [70000, 90000, 'USD'], dup: 'https://dup.example/1' },
    { title: 'RN - Night Shift', company: 'Example Health', city: 'Berlin', country: 'DE', field: 'healthcare', posted: hours(30), source: 'linkedin' },
    { title: 'Senior Software Engineer', company: 'Acme & Co', city: 'London', country: 'GB', role: 'software-engineer', mode: 'remote', level: 'senior', type: 'contract', posted: hours(40), skills: 'Python, SQL, AWS, Go, Rust' },
    { title: 'Accountant', company: 'Müller Bau', city: null, country: 'EU', role: 'accountant', posted: null, first_seen: hours(80), source: 'workday' },
    { title: 'Accountant II', company: 'Acme & Co', city: 'Pune', country: 'IN', field: 'finance', mode: 'hybrid', posted: hours(200) },
]
const url = (company, n) => `https://boards.example-ats.com/${company}/jobs/${7_000_000_000 + n}`

let n = 0
function release(jobs, version, change = {}) {
    const gz = change.bytes || gzipSync(readFileSync(writeJobsFile(path.join(root, `built-${++n}.sqlite`), jobs, { version, ...change.file })))
    const file = `search-${version}.sqlite.gz`
    return { file, gz, manifest: { schema: 1, file, built_at: null, sha256: createHash('sha256').update(gz).digest('hex'), ...change.manifest } }
}
function fakeGithub(first) {
    const state = { now: first, downloads: 0 }
    return Object.assign(state, {
        source: {
            async assets() { if (!state.now) throw new Error('GitHub answered HTTP 500'); return new Map([[MANIFEST, { id: 1 }], [state.now.file, { id: 2, digest: `sha256:${state.now.manifest.sha256}` }]]) },
            async open(a) { if (a.id === 2) state.downloads++; return Readable.from([a.id === 1 ? Buffer.from(JSON.stringify(state.now.manifest)) : state.now.gz]) },
        },
    })
}
async function indexOf(rel, opts = {}) {
    const gh = fakeGithub(rel)
    const dir = opts.dir || mkdtempSync(path.join(root, 'live-'))
    const index = createJobsIndex({ source: gh.source, dir, log: quiet, autoApply: ['greenhouse', 'workday'], ...opts })
    closers.push(() => index.stop())
    return { gh, index, dir }
}
const HIGH = { all: 1e6, search: 1e6, facets: 1e6, suggest: 1e6, job: 1e6, write: 1e6 }
async function serve(index, extra = {}) {
    const sign = (req) => { const id = req.headers.authorization; req.user = id ? { id } : null }
    const router = createJobsRouter({ index, enabled: () => true, icons: extra.icons, db: extra.db, limits: HIGH, optionalAuth: (req, _r, next) => { sign(req); next() }, requireAuth: (req, res, next) => { sign(req); return req.user ? next() : res.status(401).json({ error: 'auth required' }) }, ...extra })
    const app = express()
    app.use('/api/jobs', router.router)
    const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)) })
    closers.unshift(() => new Promise((r) => { server.closeAllConnections(); server.close(r) }))
    return async (p, { user, method = 'GET' } = {}) => {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api/jobs${p}`, { method, headers: user ? { authorization: user } : {} })
        return { status: res.status, headers: res.headers, body: await res.json() }
    }
}

test('search, filters, counts, suggestions and one job', async () => {
    const { index } = await indexOf(release(small, V1))
    assert.equal(await index.refresh(), true)
    const get = await serve(index)
    const titles = async (p) => (await get(p)).body.jobs.map((j) => j.title)

    const all = await get('/search')
    assert.equal(all.body.total, 5)
    assert.equal(all.body.version, V1)
    assert.equal(all.body.sort, 'newest')
    assert.equal(all.body.jobs[0].title, 'Registered Nurse')
    assert.equal(all.headers.get('x-robots-tag'), 'noindex')
    assert.match(all.headers.get('cache-control'), /public, max-age=60/)
    assert.ok(all.body.jobs.every((j) => !('url' in j)), 'lists never carry the advert address')
    assert.ok(all.body.jobs.every((j) => j.companyLogo === null && j.companyDomain === null && !('own_site' in j)), 'no icon source, no guess')
    assert.deepEqual((({ pay, city, mode, similar, auto_apply, source, date_is_exact }) => ({ pay, city, mode, similar, auto_apply, source, date_is_exact }))(all.body.jobs[0]),
        { pay: { min: 70000, max: 90000, currency: 'USD', per: 'year' }, city: { value: 'dallas-us', label: 'Dallas' }, mode: 'onsite', similar: 1, auto_apply: true, source: 'greenhouse', date_is_exact: true })
    assert.equal(all.body.jobs[1].source, 'linkedin')
    assert.equal(all.body.jobs[1].auto_apply, false)
    assert.equal(all.body.jobs[3].date_is_exact, false)

    assert.deepEqual((await titles('/search?q=registered%20nurse')).sort(), ['RN - Night Shift', 'Registered Nurse'])
    assert.deepEqual(await titles('/search?q=muller'), ['Accountant'])
    assert.deepEqual(await titles('/search?country=EU'), ['RN - Night Shift', 'Senior Software Engineer', 'Accountant'])
    assert.deepEqual(await titles('/search?country=DE,IN'), ['RN - Night Shift', 'Accountant II'])
    assert.deepEqual(await titles('/search?field=healthcare&field=software'), ['Registered Nurse', 'RN - Night Shift', 'Senior Software Engineer'])
    assert.deepEqual(await titles('/search?role=registered-nurse'), ['Registered Nurse'])
    assert.deepEqual(await titles('/search?company=acme-co&city=pune-in'), ['Accountant II'])
    assert.deepEqual(await titles('/search?mode=remote,hybrid'), ['Senior Software Engineer', 'Accountant II'])
    assert.deepEqual(await titles('/search?mode=none&level=none'), ['RN - Night Shift', 'Accountant'])
    assert.deepEqual(await titles('/search?type=contract'), ['Senior Software Engineer'])
    assert.deepEqual(await titles('/search?posted=24h'), ['Registered Nurse'])
    assert.deepEqual((await titles('/search?posted=3d')).length, 3)
    assert.deepEqual(await titles('/search?pay=1'), ['Registered Nurse'])
    assert.deepEqual((await titles('/search?auto_apply=1')).length, 4)
    assert.deepEqual(await titles('/search?city=nowhere'), [])
    assert.equal((await get(`/search?q=${encodeURIComponent('" OR NEAR(')}`)).status, 200)
    assert.equal((await get('/search?posted=1y')).status, 400)

    const typo = (await get('/search?q=acountant')).body
    assert.equal(typo.did_you_mean, 'accountant')
    const close = (await get('/search?q=accountant%20berlin')).body
    assert.equal(close.total, 0)
    assert.ok(close.close_matches.length >= 3)

    const c = (await get('/facets?mode=remote')).body
    assert.equal(c.total, 1)
    const n = (name, v) => c.facets[name].find((e) => e.value === v)?.count
    assert.deepEqual([n('mode', 'remote'), n('mode', 'hybrid'), n('mode', 'none')], [1, 1, 2], 'a filter does not limit its own counts')
    assert.deepEqual(c.facets.country.map((e) => [e.value, e.label, e.count]), [['GB', 'United Kingdom', 1], ['EU', 'Europe', 1]])
    const free = (await get('/facets')).body.facets
    assert.deepEqual(Object.keys(free), ['country', 'group', 'field', 'role', 'city', 'company', 'mode', 'level', 'type', 'posted', 'pay', 'auto_apply'])
    assert.deepEqual(free.posted.map((e) => e.count), [5, 1, 3, 3], 'the job without a posting date only counts under any time')
    assert.equal(free.country.find((e) => e.value === 'EU').count, 3)
    // every count is what the list then shows
    for (const [name, list] of Object.entries(free)) for (const e of list) assert.equal((await get(`/search?${name}=${encodeURIComponent(e.value)}`)).body.total, e.count, `${name}=${e.value}`)
    assert.deepEqual((await get('/facets?only=company&find=ACM')).body.facets, { company: [{ value: 'acme-co', label: 'Acme & Co', count: 2 }] })
    assert.equal((await get('/facets?only=password')).status, 400)

    assert.deepEqual((await get('/suggest?q=nur')).body.suggestions.map((s) => s.value).sort(), ['healthcare', 'registered-nurse'])
    assert.deepEqual((await get('/suggest?q=M%C3%BC')).body.suggestions, [{ kind: 'company', value: 'muller-bau', label: 'Müller Bau', count: 1 }])
    assert.deepEqual((await get('/suggest?q=n')).body.suggestions, [])

    const key = keyOf(url('example-health', 1))
    const job = await get(`/${key}`)
    assert.equal(job.body.job.url, url('example-health', 1))
    assert.deepEqual(job.body.job.locations, ['Dallas, United States'])
    assert.match(job.headers.get('cache-control'), /private/)
    assert.equal((await get(`/${keyOf('https://dup.example/1')}`)).body.job.key, key, 'a hidden duplicate opens the job shown')
    assert.equal((await get('/0123456789abcdef')).body.error.code, 'closed')
    assert.equal((await get('/etc-passwd')).status, 404)
})

test('the example file made by the crawler: opens, and every count is what the list shows', async () => {
    const at = (f) => new URL(`./fixtures/jobs-search-contract.${f}`, import.meta.url)
    const made = JSON.parse(readFileSync(at('json')))
    const { index } = await indexOf({ file: `search-${made.version}.sqlite.gz`, gz: readFileSync(at('sqlite.gz')), manifest: { ...made, file: `search-${made.version}.sqlite.gz` } })
    assert.equal(await index.refresh(), true)
    const get = await serve(index)
    const all = (await get('/search')).body
    assert.deepEqual([all.total, all.version], [made.rows, made.version])
    const { facets } = (await get('/facets')).body
    const n = (name, v) => facets[name].find((e) => e.value === v)?.count
    assert.deepEqual([n('country', 'US'), n('country', 'IN'), n('country', 'EU')], [made.by_region.US, made.by_region.IN, made.by_region.EU])
    for (const [name, list] of Object.entries(facets)) for (const e of list.slice(0, 12)) {
        assert.ok(e.label && e.count >= 0)
        assert.equal((await get(`/search?${name}=${encodeURIComponent(e.value)}`)).body.total, e.count, `${name}=${e.value}`)
    }
    for (const j of all.jobs) assert.equal(keyOf((await get(`/${j.key}`)).body.job.url), j.key)
    const nurses = (await get('/search?q=registered%20nurse')).body
    assert.ok(nurses.jobs.some((j) => /^RN/.test(j.title)))
    assert.equal((await get('/search?q=RN')).body.total, nurses.total)
})

test('icons: from the map, else from the employer\'s own career site, in lists and in the job box', async () => {
    const jobs = [['BT', 'https://jobs.bt.com/job/1'], ['Acme & Co', 'https://careers.acme-co.co.uk/2'], ['Kotak Mahindra Bank', 'https://x.fa.em2.oraclecloud.com/3']].map(([company, u], i) => ({ ...small[i], company, url: u, posted: hours(i + 1), dup: null }))
    const { index } = await indexOf(release(jobs, V1))
    await index.refresh()
    const get = await serve(index, { icons: { of: (s) => (s === 'kotak-mahindra-bank' ? { logo: null, domain: 'kotak.com' } : null) } })
    const rows = (await get('/search')).body.jobs
    assert.deepEqual(rows.map((j) => [j.company, j.companyDomain]), [['BT', 'bt.com'], ['Acme & Co', 'acme-co.co.uk'], ['Kotak Mahindra Bank', 'kotak.com']])
    const { job } = (await get(`/${rows[0].key}`)).body
    assert.deepEqual([job.companyDomain, 'own_site' in job], ['bt.com', false])
})

test('pages: 25 jobs, at most 3 per company, no job twice, 4 pages signed out and 20 signed in', async () => {
    const jobs = [...Array.from({ length: 60 }, (_, i) => ({ title: `Driver ${i}`, company: 'Big Fleet', city: 'Dallas', country: 'US', posted: hours(1) })), ...manyJobs(1200)]
    const { index } = await indexOf(release(jobs, V1))
    await index.refresh()
    const get = await serve(index)
    const seen = new Set()
    let cursor = ''
    let last
    for (let p = 1; p <= 20; p++) {
        last = await get(`/search?cursor=${cursor}`, { user: 'u1' })
        assert.equal(last.body.jobs.length, 25)
        assert.equal(last.body.page, p)
        const per = {}
        for (const j of last.body.jobs) { assert.ok(!seen.has(j.key)); seen.add(j.key); per[j.company] = (per[j.company] || 0) + 1 }
        assert.ok(Math.max(...Object.values(per)) <= 3)
        if (p === 4) assert.deepEqual((({ next, more_needs }) => ({ next, more_needs }))((await get(`/search?cursor=${cursor}`)).body), { next: null, more_needs: 'sign_in' })
        if (p === 5) assert.equal((await get(`/search?cursor=${cursor}`)).status, 403)
        cursor = last.body.next
    }
    assert.equal(cursor, null)
    assert.equal(last.body.more_needs, 'filters')
    const one = (await get('/search?company=big-fleet')).body
    assert.equal(one.jobs.filter((j) => j.company === 'Big Fleet').length, 25, 'a chosen company may fill the page')
    assert.equal(one.total, 60)
})

test('one employer with thousands of jobs does not fill the list; the count stays true and pages stay the same', async () => {
    const many = (n, company, title, h, word = 'Ombudsman') => Array.from({ length: n }, (_, i) => ({ title: `${title} ${word} ${i}`, company, city: 'Pune', country: 'IN', field: 'finance', posted: hours(h) }))
    const jobs = [...many(4700, 'Big Bank', 'Branch', 1), ...many(1600, 'Big IT', 'Support', 2), ...manyJobs(2000)]
    const { index } = await indexOf(release(jobs, V1))
    await index.refresh()
    const get = await serve(index)
    const walk = async (query, pages = 20) => {
        const keys = []
        let cursor = ''
        for (let p = 1; p <= pages; p++) {
            const { body } = await get(`/search?${query}&cursor=${cursor}`, { user: 'u1' })
            assert.equal(body.jobs.length, 25, `${query} page ${p}`)
            const per = {}
            for (const j of body.jobs) per[j.company] = (per[j.company] || 0) + 1
            assert.ok(Math.max(...Object.values(per)) <= 3, `${query} page ${p}: ${JSON.stringify(per)}`)
            keys.push(...body.jobs.map((j) => j.key))
            cursor = body.next
        }
        assert.equal(new Set(keys).size, keys.length, 'no job twice')
        return keys
    }
    const first = await walk('sort=newest')
    assert.deepEqual(await walk('sort=newest'), first)
    await walk('sort=office&first=finance')
    await walk('country=IN', 3)
    const all = (await get('/search?sort=newest')).body
    assert.equal(all.total, 8300)
    assert.equal(all.jobs.filter((j) => j.company === 'Big Bank').length, 3)
    // best match: the bank has more matches than best match looks at, the others are still there
    const q = (await get('/search?q=ombudsman&sort=best')).body
    assert.equal(q.total, 6300)
    assert.deepEqual(new Set(q.jobs.slice(0, 6).map((j) => j.company)), new Set(['Big Bank', 'Big IT']))
    // the rest is reached through the company
    const bank = (await get('/search?company=big-bank&sort=newest')).body
    assert.deepEqual([bank.total, bank.jobs.length, new Set(bank.jobs.map((j) => j.company)).size], [4700, 25, 1])
})

test('posted_before: read from files that have it, empty for the others', async () => {
    const jobs = [
        { title: 'With date', company: 'A', city: 'Pune', country: 'IN', posted: hours(5), posted_before: hours(5) },
        { title: 'Old', company: 'B', city: 'Pune', country: 'IN', posted: null, first_seen: hours(1), posted_before: hours(24 * 31) },
        { title: 'Unknown', company: 'C', city: 'Pune', country: 'IN', posted: null, first_seen: hours(1) },
    ]
    for (const before of [true, false]) {
        const { index } = await indexOf(release(jobs, V1, { file: { before } }))
        await index.refresh()
        const get = await serve(index)
        const got = Object.fromEntries((await get('/search?sort=newest')).body.jobs.map((j) => [j.title, j]))
        assert.deepEqual(['With date', 'Old', 'Unknown'].map((t) => got[t].posted_before), [null, before ? new Date(hours(24 * 31) * 1000).toISOString().replace('.000Z', 'Z') : null, null])
        assert.deepEqual(['With date', 'Old', 'Unknown'].map((t) => got[t].date_is_exact), [true, false, false])
        assert.equal((await get(`/${got.Old.key}`)).body.job.posted_before, got.Old.posted_before)
        assert.equal((await get('/search?posted=24h')).body.total, 1, 'jobs without a date are never counted as new')
    }
})

test('a new file: switched without errors, the old one is removed, an old cursor starts again', async () => {
    const { gh, index, dir } = await indexOf(release(manyJobs(3000), V1))
    const get = await serve(index)
    assert.deepEqual([(await get('/search')).status, (await get('/search')).body.error.code], [503, 'loading'])
    await index.refresh()
    assert.equal(await index.refresh(), false)
    assert.equal(gh.downloads, 1, 'the same file is not downloaded again')
    const { next } = (await get('/search')).body
    gh.now = release(manyJobs(3100, { seed: 9 }), V2)
    let done = false
    const swap = index.refresh().then((v) => { done = true; return v })
    const answers = []
    while (!done) answers.push(...await Promise.all(['nurse', 'manager', 'sales'].map((q) => get(`/search?q=${q}&city=x${answers.length}`))))
    answers.push(await get('/search?q=nurse'))
    assert.equal(await swap, true)
    assert.ok(answers.length > 6 && answers.every((a) => a.status === 200))
    assert.equal(answers.at(-1).body.version, V2)
    const again = (await get(`/search?cursor=${next}`)).body
    assert.deepEqual([again.restarted, again.page, again.version], [true, 1, V2])
    for (let i = 0; i < 50 && existsSync(path.join(dir, `search-${V1}.sqlite`)); i++) await new Promise((r) => setTimeout(r, 50))
    assert.deepEqual(readdirSync(dir).sort(), ['current.json', `search-${V2}.sqlite`])
    // a restart on the same disk needs no download
    const second = await indexOf(null, { dir })
    await second.index.start()
    assert.equal(second.index.current().version, V2)
})

test('a bad file never replaces the good one', async () => {
    const good = release(small, V1)
    const { gh, index, dir } = await indexOf(good)
    await index.refresh()
    const next = release(small, V2)
    const cases = {
        'wrong checksum': { ...next, manifest: { ...next.manifest, sha256: '0'.repeat(64) } },
        'cut file': release(small, V2, { bytes: next.gz.subarray(0, next.gz.length - 500) }),
        'not a database': release(small, V2, { bytes: gzipSync('hello '.repeat(1000)) }),
        'another format': release(small, V2, { file: { schema: '2' } }),
        'rows missing': release(small, V2, { file: { rows: 900 } }),
        'far fewer jobs': release(small.slice(0, 2), V2),
        'strange name': { ...next, manifest: { ...next.manifest, file: '../../server.js' } },
        'no manifest': null,
    }
    for (const [what, rel] of Object.entries(cases)) {
        gh.now = rel
        assert.equal(await index.refresh(), false, what)
        assert.equal(index.current().version, V1, what)
        assert.equal((await index.current().reader.call('search', {})).total, 5, what)
        assert.deepEqual(readdirSync(dir).sort(), ['current.json', `search-${V1}.sqlite`], what)
    }
    gh.now = next
    assert.equal(await index.refresh(), true)
    assert.match(shrunk({ rows: 1000, byCountry: { US: 400, IN: 600 } }, { rows: 1000, byCountry: { US: 900, IN: 100 } }), /IN fell/)
    assert.equal(shrunk(null, { rows: 1 }), null)
})

test('a wrong request is an error, not a dead search', async () => {
    const { index } = await indexOf(release(small, V1))
    await index.refresh()
    const { reader } = index.current()
    await assert.rejects(reader.call('nothing', {}), (e) => e.code === 'query_failed')
    await assert.rejects(reader.call('constructor', {}), (e) => e.code === 'query_failed')
    assert.equal((await reader.call('search', {})).total, 5)
})

test('a search thread that dies is started again; the other one answers meanwhile', async () => {
    const threads = []
    const spawn = (file, options) => { const w = new Worker(new URL('../lib/jobsSearch.worker.js', import.meta.url), { workerData: { file, ...options } }); threads.push(w); return w }
    const { index } = await indexOf(release(small, V1), { spawn })
    await index.refresh()
    const get = await serve(index)
    await threads[0].terminate()
    assert.equal((await get('/search?level=senior')).body.total, 1)
    for (let i = 0; i < 300 && threads.length < 3; i++) await new Promise((r) => setTimeout(r, 50))
    assert.equal(threads.length, 3)
    for (let i = 0; i < 100; i++) try { assert.equal((await index.current().reader.call('search', {}, 0)).total, 5); break } catch (e) { if (i === 99 || e.code !== 'unavailable') throw e; await new Promise((r) => setTimeout(r, 50)) }
})

test('limits: searches per minute, different jobs per day', async () => {
    const { index } = await indexOf(release(small, V1))
    await index.refresh()
    const get = await serve(index, { limits: { ...HIGH, search: 3 }, mayOpen: createOpenCounter({ limits: { guest: 1, member: 2 } }) })
    const codes = []
    for (let i = 0; i < 4; i++) codes.push((await get('/search')).status)
    assert.deepEqual(codes, [200, 200, 200, 429])
    assert.equal((await get('/search')).body.error.code, 'rate_limited')
    assert.equal((await get('/search', { user: 'u9' })).status, 200, 'a signed-in person has an own count')
    const [a, b] = [keyOf(url('example-health', 1)), keyOf(url('example-health', 2))]
    assert.deepEqual([(await get(`/${a}`)).status, (await get(`/${a}`)).status, (await get(`/${b}`)).status, (await get(`/${b}`, { user: 'u9' })).status], [200, 200, 429, 200])
    let day = '2026-12-30T23:59:00Z'
    const may = createOpenCounter({ limits: { guest: 1, member: 1 }, now: () => new Date(day) })
    assert.deepEqual([may('x', '1'), may('x', '2')], [true, false])
    day = '2026-12-31T00:01:00Z'
    assert.equal(may('x', '2'), true)
})

test('saved jobs: sign-in, own copy, 200 at most, closed when they leave the file', async () => {
    const db = createFakeDb({ saved_jobs: [] })
    const { gh, index } = await indexOf(release(small, V1))
    await index.refresh()
    const get = await serve(index, { db })
    const key = keyOf(url('example-health', 1))
    const path_ = `/${key}/save`
    assert.equal((await get(path_, { method: 'POST' })).status, 401)
    assert.deepEqual((await get(path_, { method: 'POST', user: 'u1' })).body, { key, saved: true })
    assert.equal((await get(path_, { method: 'POST', user: 'u1' })).status, 200)
    assert.equal((await get('/0123456789abcdef/save', { method: 'POST', user: 'u1' })).status, 404)
    const mine = (await get('/saved', { user: 'u1' })).body
    assert.equal(mine.jobs.length, 1)
    assert.equal(mine.jobs[0].title, 'Registered Nurse')
    assert.equal((await get('/saved', { user: 'u2' })).body.jobs.length, 0)

    gh.now = release(small.slice(1), V2) // its key is gone (made-up addresses follow the position)
    await index.refresh()
    const ask = (keys) => index.current().reader.call('open', { keys })
    const now = Date.now()
    const other = keyOf(url('example-health', 1))
    assert.deepEqual(await ask([other, '0123456789abcdef']), [other])
    await db.from('saved_jobs').insert([{ user_id: 'u3', key: '0123456789abcdef', url: 'x', title: 'Gone', closed_at: null }, { user_id: 'u3', key: 'fedcba9876543210', url: 'x', title: 'Long gone', closed_at: new Date(now - 91 * 86_400_000).toISOString() }])
    assert.deepEqual(await markSavedJobs(db, ask, now), { closed: 1, reopened: 0 })
    const after3 = (await get('/saved', { user: 'u3' })).body.jobs
    assert.deepEqual(after3.map((j) => [j.title, !!j.closed_at]), [['Gone', true]])
    assert.deepEqual((await get('/0123456789abcdef/save', { method: 'DELETE', user: 'u3' })).body, { key: '0123456789abcdef', saved: false })
    assert.equal((await get('/saved', { user: 'u3' })).body.jobs.length, 0)

    await db.from('saved_jobs').insert(Array.from({ length: 200 }, (_, i) => ({ user_id: 'u4', key: i.toString(16).padStart(16, '0'), url: 'x', title: 't' })))
    assert.equal((await get(`/${other}/save`, { method: 'POST', user: 'u4' })).body.error.code, 'saved_limit')
})

test('off, or not set up: the site has no jobs and nothing breaks', async () => {
    assert.equal(jobsIndexFromEnv({}, quiet), null)
    assert.equal(jobsIndexFromEnv({ JOBS_SEARCH_ENABLED: '1' }, quiet), null)
    assert.equal(jobsIndexFromEnv({ JOBS_SEARCH_ENABLED: '1', JOB_INDEX_REPO: 'bad', JOB_INDEX_TOKEN: 't' }, quiet), null)
    for (const env of [{}, { JOBS_SEARCH_ENABLED: '1' }]) {
        const section = createJobsSection({ env, log: quiet })
        section.start()
        const app = express().use('/api/jobs', section.router)
        const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)) })
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api/jobs/search`)
        assert.deepEqual([res.status, (await res.json()).error.code], [404, 'not_enabled'])
        server.closeAllConnections()
        await new Promise((r) => server.close(r))
    }
    // a thread that cannot start (package missing) leaves the index empty
    const { EventEmitter } = await import('node:events')
    const spawn = () => { const w = new EventEmitter(); w.unref = () => {}; w.terminate = async () => {}; w.postMessage = () => {}; setTimeout(() => w.emit('message', { failed: "Cannot find package 'better-sqlite3'" }), 5); return w }
    const { index } = await indexOf(release(small, V1), { spawn })
    assert.equal(await index.refresh(), false)
    assert.equal(index.current(), null)
})

test('the token goes to api.github.com only and never into an error', async () => {
    const calls = []
    const fetchFake = async (u, o) => {
        calls.push([String(u), o.headers.Authorization])
        if (String(u).includes('/releases/assets/')) return new Response(null, { status: 302, headers: { location: 'https://storage.example/file?sig=1' } })
        return String(u).startsWith('https://storage.example') ? new Response('data') : new Response('{}', { status: 401 })
    }
    const src = githubSource({ repo: 'me/private', token: 'SECRET', fetch: fetchFake })
    const parts = []
    for await (const c of await src.open({ id: 5 })) parts.push(c)
    assert.equal(Buffer.concat(parts).toString(), 'data')
    assert.deepEqual(calls.map((c) => c[1]), ['Bearer SECRET', undefined])
    await assert.rejects(src.assets(), (e) => /HTTP 401/.test(e.message) && !e.message.includes('SECRET'))
})

test('kinds of work: filter, order and counts, also for a file without the column', async () => {
    const jobs = [
        { title: 'Nurse', company: 'A', city: 'Pune', country: 'IN', field: 'healthcare', posted: hours(1) },
        { title: 'Mystery', company: 'B', city: 'Pune', country: 'IN', posted: hours(2) },
        { title: 'Accountant', company: 'C', city: 'Pune', country: 'IN', field: 'finance', posted: hours(3) },
        { title: 'Chip Designer', company: 'D', city: 'Pune', country: 'IN', field: 'mechanical', group: 'tech', posted: null, first_seen: hours(4) },
        { title: 'Developer', company: 'E', city: 'Pune', country: 'IN', field: 'software', posted: hours(5) },
    ]
    for (const groups of [true, false]) {
        const { index } = await indexOf(release(jobs, V1, { file: { groups } }))
        assert.equal(await index.refresh(), true)
        const get = await serve(index)
        const titles = async (p) => (await get(p)).body.jobs.map((j) => j.title)
        const chip = groups ? ['Chip Designer'] : []
        const rest = groups ? [] : ['Chip Designer']
        assert.deepEqual(await titles('/search?sort=office'), ['Accountant', ...chip, 'Developer', 'Nurse', 'Mystery', ...rest])
        assert.deepEqual(await titles('/search?sort=office&first=software'), ['Developer', 'Accountant', ...chip, 'Nurse', 'Mystery', ...rest])
        assert.equal((await titles('/search?sort=office&first=healthcare'))[0], 'Nurse')
        assert.equal((await titles('/search'))[0], 'Nurse')
        assert.deepEqual(await titles('/search?group=tech'), [...chip, 'Developer'])
        assert.deepEqual(await titles('/search?group=none'), ['Mystery'])
        const { group } = (await get('/facets?group=corporate')).body.facets
        assert.deepEqual(Object.fromEntries(group.map((g) => [g.value, g.count])), groups ? { tech: 2, corporate: 1, other: 1, none: 1 } : { tech: 1, corporate: 1, other: 2, none: 1 })
        assert.ok(!(await titles('/search?posted=24h')).includes('Chip Designer'), 'no posting date: not "posted in the last 24 hours"')
        assert.equal((await get('/facets')).body.facets.posted.find((p) => p.value === '24h').count, 4)
        assert.equal((await get('/search?sort=office&first=<x>')).status, 400)
    }
})
