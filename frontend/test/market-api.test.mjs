// What the redesigned market page asks for: one field, a small answer, a search, honest 30-day changes, readable names, few waits.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import express from 'express'
import { companyName, showCompanies } from '../lib/companyName.js'
import { compact, createMarketService, fetchAll } from '../lib/market.js'
import { marketFixtureTables, memoryDb } from '../lib/marketFixtures.js'
import { addDays, monthOfDays } from '../lib/marketMath.js'
import { createMarketRouter } from '../routes/market.js'

const servers = []
after(() => servers.forEach((s) => s.close()))
async function api(db) {
    const app = express().use('/m', createMarketRouter({ service: createMarketService({ db }), env: { MARKET_ENABLED: '1' } }))
    const s = await new Promise((ok) => { const x = app.listen(0, '127.0.0.1', () => ok(x)) })
    servers.push(s)
    return async (p) => { const r = await fetch(`http://127.0.0.1:${s.address().port}/m${p}`); const text = await r.text(); return { status: r.status, size: text.length, body: JSON.parse(text) } }
}
const LAST = '2026-12-27'
/** The sample with a run 30 days before the newest one. */
const withMonth = () => { const t = marketFixtureTables(); t.market_run.unshift({ ...t.market_run[0], day: addDays(LAST, -29) }); return t }

test('a 30-day change needs days that are about 30 days apart', async () => {
    const runs = (...back) => back.map((n) => ({ day: addDays(LAST, -n) }))
    assert.ok(!monthOfDays([]) && !monthOfDays(runs(2, 1, 0)) && !monthOfDays(runs(26, 5, 0)) && !monthOfDays(runs(45, 5, 0)))
    assert.ok(monthOfDays(runs(27, 0)) && monthOfDays(runs(60, 30, 0)))
    const young = createMarketService({ db: memoryDb(marketFixtureTables()) })
    for (const scope of ['all', 'tech']) {
        const o = await young.overview('US', scope)
        assert.ok([o.all, ...o.roles, ...o.fields].every((r) => r.change30 === null), scope)
    }
    assert.equal((await young.role('data-analyst', 'US')).role.change30, null)
    const old = createMarketService({ db: memoryDb(withMonth()) })
    assert.ok((await old.overview('US')).roles.some((r) => r.change30 !== null))
    assert.notEqual((await old.role('data-analyst', 'US')).role.change30, null)
})

test('one field: its own total, roles, companies, cities and series', async () => {
    const get = await api(memoryDb(marketFixtureTables()))
    const { status, body } = await get('/overview?country=US&field=data_ai')
    assert.equal(status, 200)
    assert.deepEqual(body.field, { id: 'data_ai', label: body.all.label })
    assert.equal(body.all.role, 'field:data_ai')
    assert.ok(body.all.open && body.all.new7 && body.all.companies && body.all.stats.companies.length && body.all.stats.cities.length)
    assert.ok(body.roles.length && body.roles.every((r) => r.field === 'data_ai'))
    assert.equal(body.daily.at(-1).open, body.all.open)
    assert.ok(body.pastRoles.every((r) => r.field === 'data_ai'))
    for (const bad of ['field=nope', 'field=', 'field=data_ai&field=qa', 'field=constructor', 'view=x']) assert.equal((await get(`/overview?${bad}`)).status, 400, bad)
    // only the older count
    const t = marketFixtureTables()
    const past = await api(memoryDb({ market_past: t.market_past, market_now: [] }))
    const p = (await past('/overview?country=US&field=data_ai&view=compact')).body
    assert.deepEqual([p.basis, p.field.id, p.all.role], ['past', 'data_ai', 'field:data_ai'])
    assert.ok(p.all.open > 0 && p.roles.length && p.roles.every((r) => r.field === 'data_ai' && r.change30 === null))
})

test('the small answer: the same numbers in a few kilobytes', async () => {
    const get = await api(memoryDb(marketFixtureTables()))
    const full = await get('/overview?country=US'); const small = await get('/overview?country=US&view=compact')
    assert.ok(small.size < 12_000 && small.size * 4 < full.size, `${small.size} of ${full.size}`)
    const s = small.body
    assert.deepEqual([s.all.open, s.all.new7, s.all.companies], [full.body.all.open, full.body.all.new7, full.body.all.companies])
    assert.equal(s.roles_total, full.body.roles.length)
    assert.equal(s.roles.length, 10)
    assert.equal(s.roles[0].open, Math.max(...full.body.roles.map((r) => r.open)))
    assert.equal(s.fields.length, full.body.fields.length)
    assert.ok(s.companies.length === 10 && s.cities.length && s.daily.length && s.past.length)
    assert.deepEqual(compact({ ready: false, country: 'US' }), { ready: false, country: 'US' })
})

test('the search: roles, fields and companies', async () => {
    const db = memoryDb(marketFixtureTables())
    const calls = []
    db.rpc = async (name, args) => { calls.push([name, args]); return { data: [{ slug: 'lowes', name: 'lowes', open: '12' }], error: null } }
    const get = await api(db)
    const r = (await get('/suggest?country=US&q=data')).body
    assert.ok(r.roles.some((x) => x.role === 'data-analyst') && r.fields.some((f) => f.id === 'data_ai'))
    assert.deepEqual(r.companies, [{ slug: 'lowes', name: "Lowe's", open: 12 }])
    assert.deepEqual(calls[0], ['market_company_search', { p_q: 'data', p_country: 'US', p_limit: 6 }])
    assert.deepEqual((await get('/suggest?q=d')).body.roles, [])
    for (const bad of [`q=${'x'.repeat(61)}`, 'q=ab&limit=99', 'q=ab&q=cd', 'q=ab&country=XX']) assert.equal((await get(`/suggest?${bad}`)).status, 400, bad)
    db.rpc = async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } })
    const without = await get('/suggest?country=US&q=data')
    assert.ok(without.status === 200 && without.body.roles.length && !without.body.companies.length, 'works before sql/81')
})

test('company names: known ones, safe rules, and no change to a name someone wrote', () => {
    const cases = {
        lowes: "Lowe's", jeffersonhealth: 'Jefferson Health', 'hy-vee': 'Hy-Vee', 'cvs-health': 'CVS Health', somewherehealth: 'Somewhere Health', 'acme-of-ohio': 'Acme of Ohio', abc: 'ABC',
        multicorp: 'Multicorp', health: 'Health', 'BAYADA Home Health Care': 'BAYADA Home Health Care', eBay: 'eBay', 'Pied_Piper': 'Pied Piper', '1x': '1x', constructor: 'Constructor',
    }
    for (const [k, v] of Object.entries(cases)) assert.equal(companyName(k), v, k)
    assert.equal(companyName(null, 'shake-shack'), 'Shake Shack')
    assert.equal(companyName('', ''), '')
    const body = { jobs: [{ key: 'a', company: 'lowes', company_slug: 'lowes' }], items: [{ company: 'tjx' }], item: null, facets: { company: [{ value: 'lowes', label: 'lowes', count: 2 }], role: [] }, suggestions: [{ kind: 'company', label: 'hyvee' }, { kind: 'role', label: 'nurse' }] }
    const before = JSON.stringify(body)
    const out = showCompanies(body)
    assert.deepEqual([out.jobs[0].company, out.items[0].company, out.facets.company[0].label, out.facets.company[0].value, ...out.suggestions.map((s) => s.label)], ["Lowe's", 'TJX', "Lowe's", 'lowes', 'Hy-Vee', 'nurse'])
    assert.equal(JSON.stringify(body), before, 'the kept answer is not changed')
})

/**
 * Counts the waits without a clock: calls asked for at the same time are answered together, and that is one wait. A call that is
 * only asked for after an answer is a second one. Every answer says how many rows there are, like the real API.
 */
function slow(tables) {
    const real = memoryDb(tables)
    const seen = { calls: 0, waits: 0 }
    let open = null
    // answers go out when the code has nothing left to do but wait: a few empty turns of the event loop
    const answer = () => (open ||= (async () => {
        for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r))
        open = null
        seen.waits++
    })())
    return {
        seen,
        from(name) {
            const wrap = (q, all) => new Proxy(q, { get: (t, k) => {
                if (k === 'then') return (ok, no) => { seen.calls++; return answer().then(async () => { const out = await t; return { ...out, ...(out.data ? { count: (await all).data.length } : {}) } }).then(ok, no) }
                return (...a) => { t[k](...a); if (['eq', 'in', 'gte'].includes(k)) all[k](...a); return wrap(t, all) }
            } })
            return wrap(real.from(name), memoryDb(tables, 1e6).from(name))
        },
    }
}
test('a role or a field waits for the database once, not four times', async () => {
    const db = slow(marketFixtureTables())
    const svc = createMarketService({ db })
    const waits = async (fn) => { const before = db.seen.waits; await fn(); return db.seen.waits - before }
    assert.equal(await waits(() => svc.role('data-analyst', 'US')), 1, 'role')
    assert.ok(db.seen.calls >= 4, 'several reads, all in that one wait')
    assert.equal(await waits(() => svc.overview('US', 'all', 'qa')), 1, 'field')
    const many = slow({ t: Array.from({ length: 1500 }, (_, i) => ({ id: i })) })
    assert.equal((await fetchAll(() => many.from('t').select('*').order('id'))).length, 1500)
    assert.deepEqual(many.seen, { calls: 2, waits: 2 })
})
