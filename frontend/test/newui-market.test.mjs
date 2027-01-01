// The Market page's numbers and words. Run: node --test test/newui-market.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { change, coverage, entity, find, history, makeUp, newWhen, nth, pct, roleHistory, signedPct, slugOf, startCountry, view } from '../src/newui/pages/market/model.js'
import { cities, cityCode } from '../src/newui/pages/market/geo.js'

const week = (i) => new Date(Date.UTC(2026, 9, 12 + 7 * i)).toISOString().slice(0, 10)
const past = (opens, part = 1) => opens.map((open, i) => ({ week: week(i), open, part }))
const answer = (more = {}) => ({
    ready: true, basis: 'own', country: 'IN', run: { day: '2026-12-31', days: 4, boards: 10 },
    all: { open: 1000, new7: 200, companies: 50, stats: {} },
    fields: [{ field: 'software', label: 'Software Engineering', open: 400 }, { field: 'healthcare', label: 'Healthcare', open: 500 }, { field: 'hr', label: 'Human Resources', open: 60 }],
    roles: [{ role: 'software-engineer', label: 'Software Engineer', field: 'software', open: 300 }, { role: 'registered-nurse', label: 'Registered Nurse', field: 'healthcare', open: 450 }],
    past: [], pastRoles: [], weekly: [], ...more,
})

test('growth is never the raw step between two counts', () => {
    // one more open job in ten is found because more boards are read: like for like nothing changed
    const own = [100, 200, 400, 800, 1600].map((open, i) => ({ week: week(i), open, lfl: 1 }))
    assert.ok(history([], own).every((p) => p.v === 0))
    assert.equal(change(history([], own)).v, 0)
    // a missing ratio starts a new run, it is not filled in
    const gap = own.map((w, i) => (i === 2 ? { ...w, lfl: null } : w))
    assert.deepEqual(history([], gap).map((p) => p.run), [0, 0, 1, 1, 1])
    // while the older weekly count is used, our own weeks are not joined to it
    assert.equal(history(past([100, 100, 100, 110]), own).length, 4)
})
test('a change of the way of counting, or a missing week, breaks the line', () => {
    const rows = [...past([100, 110]), { week: week(2), open: 300, part: 2 }, { week: week(4), open: 300, part: 2 }]
    assert.deepEqual(history(rows).map((p) => p.run), [0, 0, 1, 2])
    assert.equal(change(history(rows)), null)
})
test('no change from small numbers', () => {
    assert.equal(change(roleHistory(past([1000, 1000, 1000, 1000]), [2, 4, 6, 8])), null)
    assert.equal(change(history(past([1000, 1000, 1000, 1100]))).v.toFixed(2), '0.10')
})
test('what the API does not know stays empty', () => {
    const v = view(answer())
    assert.equal(v.all.pay, null); assert.equal(v.all.exp, null); assert.equal(v.fields[0].n, null); assert.equal(v.weeks, null)
    assert.ok(v.roles.every((r) => r.g === null && r.pay === null))
    assert.equal(view({ ready: false }), null)
    // change30 is not read: with a few days counted it is not a 30-day change
    assert.ok(!('change30' in entity({ open: 5, change30: 0.4 })))
})
test('jobs without a profession: a short line while they are many, nothing when they are few', () => {
    assert.equal(coverage(view(answer({ all: { open: 2000, stats: {} } }))), '960 of 2,000 jobs are sorted by profession so far.')
    assert.equal(coverage(view(answer())), null)
})
test('tech, corporate, product and design shares, when the answer has them', () => {
    const e = (groups) => entity({ open: 1000, stats: { groups } })
    assert.equal(makeUp(e([{ k: 'tech', n: 450 }, { k: 'product_design', n: 50 }, { k: 'corporate', n: 350 }, { k: 'other', n: 80 }, { k: 'unknown', n: 70 }])), '45% tech, 35% corporate, 5% product and design')
    assert.equal(makeUp(e([{ k: 'tech', n: 10 }, { k: 'corporate', n: 350 }])), '1% tech, 35% corporate')
    assert.equal(makeUp(e(undefined)), null)
})
test('search: office work first, then by name', () => {
    const v = view(answer())
    const open = find('', { fields: v.fields, roles: v.roles, all: v.all })
    assert.deepEqual(open.map((o) => o.f || 'all'), ['all', 'software', 'hr', 'healthcare'])
    assert.equal(find('nurse', { fields: v.fields, roles: v.roles, all: v.all }).some((o) => o.r === 'registered-nurse'), true)
    assert.deepEqual(find('zzz', { fields: v.fields, roles: v.roles, all: v.all }), [])
})
test('country: address, last visit, account, clock', () => {
    assert.equal(startCountry({ asked: 'EU', last: 'US', own: 'IN' }), 'EU')
    assert.equal(startCountry({ asked: 'xx', last: 'US', own: 'IN' }), 'US')
    assert.equal(startCountry({ own: 'EU' }), 'EU')
    assert.equal(startCountry({ zone: 'America/Chicago' }), 'US')
    assert.equal(startCountry({ zone: 'Asia/Kolkata' }), 'IN')
})
test('words', () => {
    assert.deepEqual([1, 2, 3, 4, 11, 12, 21].map(nth), ['1st', '2nd', '3rd', '4th', '11th', '12th', '21st'])
    assert.equal(signedPct(-0.0001), '0%'); assert.equal(signedPct(-0.051), '−5.1%'); assert.equal(signedPct(0.12), '+12%')
    assert.equal(pct(1, 1000), 'under 1%'); assert.equal(newWhen(4), 'in 4 days'); assert.equal(newWhen(9), 'this week')
})
test('cities: one circle for a region, and a filter the jobs page understands', () => {
    const list = cities([{ k: 'Noida', n: 5 }, { k: 'Gurugram', n: 4 }, { k: 'Pune', n: 3 }], 'IN')
    assert.equal(list[0].n, 9); assert.deepEqual(list[0].of, ['Noida', 'Gurugram'])
    assert.equal(slugOf(`Pune ${cityCode('Pune', 'IN')}`), 'pune-in')
    assert.equal(slugOf('São Paulo'), 'sao-paulo')
})
test('no developer wording on the page', () => {
    for (const f of ['Market.jsx', 'market/figures.jsx', 'market/Slice.jsx', 'market/Search.jsx', 'market/model.js']) assert.doesNotMatch(readFileSync(new URL(`../src/newui/pages/${f}`, import.meta.url), 'utf8'), /could not be matched|fit no role/)
})
