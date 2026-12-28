// The market pages: maths, the finding sentences, the API over a fake Supabase, and what search engines are told.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import express from 'express'
import { createFakeDb } from './fixtures/fakeSupabase.mjs'
import { createMarketService, fetchAll, fixturesAllowed, marketEnabled, missingTable } from '../lib/market.js'
import { marketFixtureTables, memoryDb } from '../lib/marketFixtures.js'
import { marketHead } from '../lib/marketSeo.js'
import { classifyRoute, renderIndex } from '../lib/seoHead.js'
import { createMarketRouter } from '../routes/market.js'
import * as m from '../lib/marketMath.js'
import * as say from '../lib/marketText.js'
import { pickedRole, rememberRole, withPickedRole } from '../src/lib/marketPrefill.js'
import { activeTab, tabsFor } from '../src/pages/apply/paths.js'

const day = (n) => m.addDays('2026-12-01', n)
const row = (i, x) => ({ day: day(i), open: 100, new: 5, closed: 3, lfl_now: 100, lfl_prev: 100, ...x })
const now = (x) => ({ country: 'US', role: 'data-analyst', label: 'Data Analyst', field: 'data_ai', kind: 'role', day: '2026-12-27', open: 120, new7: 10, closed7: 5, companies: 40, change30: 0.05, remote_share: 0.2, entry_share: 0.1, pay_cur: null, pay_p50: null, pay_n: null, stats: {}, ...x })
const run = { day: '2026-12-27', built_at: '2026-12-27T08:00:00Z', boards_answered: 100, boards_both: 90, jobs: 1000, unmapped: 250, desc_known: 700, pay_known: 100, level_unknown: 600 }

test('a fair change is the product of the daily ratios; few or unusable days give nothing', () => {
    assert.ok(Math.abs(m.fairChange([1.1, 1.1]) - 0.21) < 1e-9)
    assert.equal(m.fairChange([]), null)
    assert.equal(m.fairChange([0, NaN, null]), null)
    assert.equal(m.changeOfDays([row(0), row(1), row(2)]), null)
    // the first day's ratio compares to a day outside the window
    const rows = [row(0, { lfl_now: 900, lfl_prev: 100 }), row(1, { lfl_now: 110 }), row(2), row(3, { lfl_now: 50, lfl_prev: 0 })]
    assert.ok(Math.abs(m.changeOfDays(rows) - 0.1) < 1e-9)
    assert.ok(Math.abs(m.changeOfWeeks([{ lfl: 9 }, { lfl: 1.5 }, { lfl: null }, { lfl: 2 }]) - 2) < 1e-9)
})

test('missing days are gaps, never zeros, and the window ends at the newest day', () => {
    const s = m.dailySeries([row(0), row(2, { open: 7 }), row(40)])
    assert.equal(s.collected, 1, 'days older than 30 are left out')
    const g = m.dailySeries([row(0), row(1), row(3)])
    assert.deepEqual(g.points.map((p) => p.open), [100, 100, null, 100])
    assert.equal(g.points[2].new, null)
    assert.equal(g.collected, 3)
    assert.equal(m.weeklySeries([{ week: '2026-12-07', open: 1 }, { week: '2026-12-21', open: 2 }]).points.length, 3)
    assert.equal(m.dailySeries([]).points.length, 0)
})

const past = (weeks, x = {}) => weeks.map(([week, open, part]) => ({ week, open, new: 5, remote_share: 0.123, pay_usd_p50: null, part, ...x }))

test('the older count: a gap where counting changed, and a change inside the newest part only', () => {
    const rows = past([['2026-11-02', 900, 1], ['2026-11-09', 1000, 1], ['2026-11-23', 500, 2], ['2026-11-30', 490, 2], ['2026-12-07', 470, 2], ['2026-12-14', 450, 2]])
    const p = m.pastSeries(rows)
    assert.deepEqual(p.open.map((x) => x.value), [900, 1000, null, 500, 490, 470, 450])
    assert.ok(Math.abs(p.change + 0.1) < 1e-9 && p.weeks === 3 && p.split)
    assert.equal(p.remote[0].value, 12.3)
    assert.ok(p.pay.every((x) => x.value === null), 'unknown pay stays empty')
    assert.equal(say.pastLine(p), 'Open jobs in this older count fell about 10% over the last 3 weeks.')
    const short = m.pastSeries(rows.slice(0, 5))
    assert.equal(short.change, null, '3 weeks after the break are not enough, and the old weeks are not used')
    assert.equal(say.pastLine(short), null)
})

test('pay is written the local way and unknown is null', () => {
    assert.equal(m.money(145000, 'USD'), '$145k')
    assert.equal(m.money(62000, 'EUR'), '€62k')
    assert.equal(m.money(1850000, 'INR'), '₹18.5 lakh')
    assert.equal(m.money(12000000, 'INR'), '₹1.2 crore')
    assert.equal(m.money(null, 'USD'), null)
    assert.equal(m.signed(null), null)
    assert.equal(m.signed(0.031), '+3%')
    assert.equal(m.percent(0.001), 'under 1%')
})

test('role keys are strict', () => {
    for (const ok of ['data-analyst', 'cpp-developer', 'dotnet-developer', 'field:data_ai']) assert.ok(m.isRoleKey(ok), ok)
    for (const bad of ['*', '', 'Data', 'a b', 'a/b', 'field:', 'field:A', 'x'.repeat(101), '<script>', '-a', null]) assert.ok(!m.isRoleKey(bad), String(bad))
    assert.equal(m.rolePath('/market', 'data-analyst'), '/market/data-analyst')
    assert.equal(m.rolePath('/market', 'field:data_ai'), '/market/field:data_ai')
})

test('a finding is said only when the data is known and the sample is big enough', () => {
    assert.equal(say.headline({ open: 1200, change: 0.031, span: '18 days', country: 'US' }), 'Open jobs in the United States are up 3% in 18 days.')
    assert.equal(say.headline({ open: 1200, change: -0.001, span: '18 days', country: 'IN' }), 'Open jobs in India are about the same as 18 days ago.')
    assert.equal(say.headline({ open: 1, change: null, country: 'EU', label: 'Data Analyst' }), 'There is 1 open Data Analyst job in Europe.')
    assert.equal(say.headline({ open: null }), null)
    assert.equal(say.skillLine({ n: 19, top: [{ k: 'SQL', n: 10 }] }), null)
    assert.equal(say.skillLine({ n: 40, top: [{ k: 'SQL', n: 10 }] }), 'SQL is asked for most. 25% of adverts name it.')
    assert.equal(say.entryLine({ entryShare: null, exp: { n: 500 } }), null)
    assert.equal(say.entryLine({ entryShare: 0.2, exp: { n: 5 } }), null)
    assert.equal(say.entryLine({ entryShare: 0.24, exp: { n: 500 } }), 'Of the jobs that state years, 24% ask for 0 to 2.')
    assert.equal(say.payLine(undefined), null)
    assert.equal(say.freshLine({ known: 5, d3: 1 }), null)
    assert.equal(say.weekdayLine([1, 1, 1, 1, 1, 0, 0]), null)
    assert.equal(say.weekdayLine([10, 30, 10, 10, 10, 0, 0]), 'More jobs are posted on Tuesday than on any other day.')
    assert.equal(say.weekdayLine([30, 30, 10, 10, 10, 0, 0]), null, 'no clear winner')
    assert.equal(say.visaLine({ n: 10, yes: 1, no: 1 }), null)
    assert.match(say.visaLine({ n: 100, yes: 2, no: 8 }), /^2% of adverts offer visa support and 8% refuse it/)
    assert.equal(say.closingLine({ closed7: 4, open: 100, days: 3, country: 'US' }), null)
    assert.equal(say.newJobs({ new7: 4, days: 2, country: 'US' }), '4 new jobs appeared since we started counting, 2 days ago.')
})

test('the list sorts unknown values last and movers need 100 open jobs', () => {
    const roles = [now({ role: 'a', label: 'A', pay_p50: null }), now({ role: 'b', label: 'B', pay_p50: 5 }), now({ role: 'c', label: 'C', pay_p50: 9 })]
    assert.deepEqual(m.filterRoles(roles, { sort: 'pay' }).map((r) => r.label), ['C', 'B', 'A'])
    assert.deepEqual(m.filterRoles(roles, { sort: 'pay', dir: 'asc' }).map((r) => r.label), ['B', 'C', 'A'])
    assert.equal(m.filterRoles(roles, { q: 'b' }).length, 1)
    const mv = m.movers([now({ role: 'tiny', open: 9, change30: 3 }), now({ role: 'up', change30: 0.2 }), now({ role: 'down', change30: -0.2 }), now({ role: 'flat', change30: 0.001 })])
    assert.deepEqual([mv.up.map((r) => r.role), mv.down.map((r) => r.role)], [['up'], ['down']])
})

const servers = []
after(() => servers.forEach((s) => s.close()))
async function api(db, env = { MARKET_ENABLED: '1' }) {
    const app = express()
    app.use('/api/market', createMarketRouter({ service: createMarketService({ db }), env }))
    const server = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)) })
    servers.push(server)
    return async (path) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/market${path}`); return { status: r.status, body: await r.json(), cache: r.headers.get('cache-control') } }
}
const seeded = () => createFakeDb({
    market_run: [run],
    market_now: [now({ role: '*', label: 'All jobs', field: null, kind: 'all', open: 900 }), now({ role: 'field:data_ai', label: 'Data', kind: 'field', open: 300 }),
        now({ stats: { titles: [{ k: 'Data Analyst', n: 4 }] } }), now({ country: 'IN', role: 'sales-executive', label: 'Sales Executive', field: 'sales', open: 12 })],
    market_day: [{ country: 'US', role: '*', ...row(0) }, { country: 'US', role: 'data-analyst', ...row(0) }],
    market_week: [],
    aa_role_counts: [{ country: 'US', role: 'Data Analyst', n: 33 }],
})

test('the overview gives light role rows, run facts and the series', async () => {
    const get = await api(seeded())
    const r = await get('/overview?country=US')
    assert.equal(r.status, 200)
    assert.match(r.cache, /public/)
    assert.equal(r.body.ready, true)
    assert.equal(r.body.all.open, 900)
    assert.equal(r.body.roles.length, 1)
    assert.equal(r.body.fields.length, 1)
    assert.ok(!('stats' in r.body.roles[0]))
    assert.equal(r.body.run.unmappedShare, 0.25)
    assert.equal(r.body.run.days, 1)
    assert.equal(r.body.daily.length, 1)
    assert.equal((await get('/overview')).body.country, 'US', 'US by default')
    assert.deepEqual((await get('/overview?country=EU')).body, { ready: false, country: 'EU' })
})

test('the older count comes with the page, and its missing table changes nothing', async () => {
    const without = await api(seeded())
    for (const p of ['/overview?country=US', '/role/data-analyst?country=US']) {
        const r = (await without(p)).body
        assert.ok(r.ready && Array.isArray(r.past) && !r.past.length, p)
    }
    const svc = createMarketService({ db: memoryDb(marketFixtureTables()) })
    const role = await svc.role('data-analyst', 'US')
    assert.equal(role.past.length, 10)
    assert.ok((await svc.overview('IN')).past.length)
    const tables = marketFixtureTables()
    delete tables.market_past
    const old = await createMarketService({ db: memoryDb(tables) }).role('data-analyst', 'US')
    assert.ok(old.found && old.daily.length && !old.past.length)
})

test('a role: its facts, field, applyable count, other countries and not found', async () => {
    const get = await api(seeded())
    const r = (await get('/role/data-analyst?country=US')).body
    assert.equal(r.found, true)
    assert.equal(r.applyable, 33)
    assert.equal(r.field.role, 'field:data_ai')
    assert.equal(r.role.stats.titles[0].n, 4)
    const elsewhere = (await get('/role/sales-executive?country=US')).body
    assert.deepEqual([elsewhere.found, elsewhere.countries, elsewhere.label], [false, ['IN'], 'Sales Executive'])
    const inIndia = (await get('/role/sales-executive?country=IN')).body
    assert.equal(inIndia.applyable, null, 'no count, no line')
    assert.equal((await get('/role/field:data_ai?country=US')).body.role.kind, 'field')
    const unknown = await get('/role/nothing-here?country=US')
    assert.equal(unknown.status, 404)
    assert.equal(unknown.body.error.code, 'not_found')
})

test('switch off and bad input are refused', async () => {
    const off = await api(seeded(), {})
    for (const p of ['/overview', '/role/data-analyst']) {
        const r = await off(p)
        assert.equal(r.status, 404)
        assert.equal(r.body.error.code, 'not_enabled')
    }
    const get = await api(seeded())
    for (const p of ['/overview?country=XX', '/overview?country=us', '/overview?country=US&country=IN', '/role/data-analyst?country=', '/role/%2A', '/role/BAD', '/role/a%20b', "/role/a'--"]) assert.equal((await get(p)).status, 400, p)
    assert.ok(marketEnabled({ MARKET_ENABLED: '1' }) && !marketEnabled({ MARKET_ENABLED: 'true' }))
})

test('missing tables are "not ready"; other database errors are a 500 with no details', async () => {
    const broken = (error) => ({ from: () => { const q = new Proxy({}, { get: (_t, k) => (k === 'then' ? (ok) => ok({ data: null, error }) : () => q) }); return q } })
    const gone = await api(broken({ code: 'PGRST205', message: "Could not find the table 'public.market_now'" }))
    for (const p of ['/overview', '/role/data-analyst']) {
        const r = await gone(p)
        assert.equal(r.status, 200, p)
        assert.equal(r.body.ready, false)
    }
    assert.ok(missingTable({ code: '42P01' }) && !missingTable({ code: '57014', message: 'timeout' }))
    const down = await api(broken({ code: '57014', message: 'secret table detail' }))
    const r = await down('/overview')
    assert.equal(r.status, 500)
    assert.doesNotMatch(JSON.stringify(r.body), /secret/)
})

test('nothing is cut at 1,000 rows, even if the API returns fewer a call', async () => {
    const many = Array.from({ length: 2300 }, (_, i) => now({ role: `role-${String(i).padStart(4, '0')}`, label: `Role ${i}` }))
    const db = createFakeDb({ market_run: [run], market_now: [now({ role: '*', kind: 'all', label: 'All jobs' }), ...many], market_day: [], market_week: [] })
    const svc = createMarketService({ db })
    assert.equal((await svc.overview('US')).roles.length, 2300)
    assert.equal((await svc.indexable()).length, 2300)
    // a server that gives 500 a call
    const small = memoryDb({ t: Array.from({ length: 1201 }, (_, i) => ({ id: i })) }, 500)
    assert.equal((await fetchAll(() => small.from('t').select('*').order('id'))).length, 1201)
})

test('sample data: only for a local preview, and marked', async () => {
    assert.ok(fixturesAllowed({ MARKET_FIXTURES: '1' }))
    assert.ok(!fixturesAllowed({}))
    assert.ok(!fixturesAllowed({ MARKET_FIXTURES: '1', NODE_ENV: 'production' }))
    assert.ok(!fixturesAllowed({ MARKET_FIXTURES: '1', RAILWAY_ENVIRONMENT: 'production' }))
    assert.ok(!fixturesAllowed({ MARKET_FIXTURES: '1', RAILWAY_PROJECT_ID: 'x' }))
    const svc = createMarketService({ db: memoryDb(marketFixtureTables()), sample: true })
    const out = await svc.overview('IN')
    assert.ok(out.sample && out.ready)
    assert.ok(out.roles.every((r) => r.pay_p50 === null), 'India has no pay in the sample either')
})

test('search engines: thin, unknown and switched-off pages are noindex', async () => {
    assert.deepEqual(classifyRoute('/market'), { kind: 'public', key: 'market' })
    assert.deepEqual(classifyRoute('/market/data-analyst'), { kind: 'public', key: 'marketRole', slug: 'data-analyst' })
    assert.equal(classifyRoute('/market/field%3Adata_ai').slug, 'field:data_ai')
    assert.equal(classifyRoute('/market/BAD').kind, 'noindex')
    assert.equal(classifyRoute('/market/%E0%A4').kind, 'noindex')
    assert.equal(classifyRoute('/apply/market').kind, 'noindex')
    assert.equal(classifyRoute('/marketing').kind, 'passthrough')

    const service = createMarketService({ db: seeded() })
    const head = (path, enabled = true) => marketHead({ service, classify: classifyRoute(path), enabled })
    assert.equal((await head('/market')).noindex, false)
    const good = await head('/market/data-analyst')
    assert.equal(good.noindex, false)
    assert.equal(good.title, 'Data Analyst Jobs: Demand, Pay and Skills | Vloombox')
    assert.match(good.description, /^120 open Data Analyst jobs in the United States/)
    assert.equal((await head('/market/sales-executive')).noindex, true, 'under 30 open jobs everywhere')
    assert.deepEqual(await head('/market/nothing-here'), { noindex: true, status: 404 })
    assert.deepEqual(await head('/market/data-analyst', false), { noindex: true })
    assert.deepEqual(await service.indexable(), ['data-analyst'])
    const empty = createMarketService({ db: createFakeDb({}) })
    assert.deepEqual(await marketHead({ service: empty, classify: classifyRoute('/market'), enabled: true }), { noindex: true, status: 200 })

    const template = '<html><head><title>x</title><meta name="description" content="x" /></head><body></body></html>'
    const html = renderIndex(template, { classify: classifyRoute('/market/data-analyst'), base: 'https://www.vloombox.in', path: '/market/data-analyst', market: good })
    assert.match(html, /<title>Data Analyst Jobs/)
    assert.match(html, /rel="canonical" href="https:\/\/www\.vloombox\.in\/market\/data-analyst"/)
    assert.doesNotMatch(html, /noindex/)
    const thin = renderIndex(template, { classify: { kind: 'noindex' }, base: 'https://x', path: '/market/a', market: { title: 'A & B' } })
    assert.match(thin, /noindex/)
    assert.match(thin, /<title>A &amp; B<\/title>/)
})

test('the tabs: Market takes the Wallet place only with the switch on', () => {
    assert.deepEqual(tabsFor(true).map((t) => t.label), ['Home', 'Applications', 'Market', 'Profile'])
    assert.deepEqual(tabsFor(false).map((t) => t.label), ['Home', 'Applications', 'Wallet', 'Profile'])
    const on = (p) => activeTab(p, { market: true })
    assert.deepEqual(['/apply/market', '/apply/market/data-analyst', '/apply/wallet', '/apply/me', '/apply'].map(on), ['market', 'market', 'me', 'me', 'home'])
    assert.equal(activeTab('/apply/wallet'), 'wallet', 'off in node, where there is no build flag')
    assert.match(readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8'), /MARKET_ENABLED && <Route path="\/market\/:role"/)
    assert.match(readFileSync(new URL('../src/lib/marketFlag.js', import.meta.url), 'utf8'), /import\.meta\.env\?\.VITE_MARKET === '1'/)
})

test('a role picked on a market page is ticked alone, for half an hour', () => {
    const list = [{ t: 'Software Engineer', kind: 'same', on: true }, { t: 'data analyst', kind: 'close', on: false }]
    assert.deepEqual(withPickedRole(list, 'Data Analyst'), [{ t: 'Data Analyst', kind: 'same', on: true }, { ...list[0], on: false }])
    assert.equal(withPickedRole(list, null), list)
    const store = new Map(); const s = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }
    rememberRole('Data Analyst', { store: s, now: 1000 })
    assert.equal(pickedRole({ store: s, now: 2000 }), 'Data Analyst')
    assert.equal(pickedRole({ store: s, now: 1000 + 31 * 60_000 }), null)
})
