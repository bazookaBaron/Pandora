// Jobs page: address <-> filters, the order of the list, and words for pay and dates. Run: node --test test/newui-jobs.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { age, ageLong, board, count, experience, payBar, payText, posted, webUrl } from '../src/newui/pages/jobs/format.js'
import { apiFilters, clearAll, clearOne, guessRegion, onFilters, readState, sortOf, sortsFor, toggleValue, writeState } from '../src/newui/pages/jobs/state.js'
import { FIELD_GROUP, parseFilters, parseFirst, parseSort } from '../lib/jobsQuery.js'

// what lib/useJobs.js sends
const sent = (f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v === true ? '1' : v]).filter(([, v]) => v))
const read = (q, r) => readState(new URLSearchParams(q), r)

test('filters survive the address both ways; rubbish is dropped', () => {
    const q = 'country=US&q=data+analyst&group=corporate&field=finance%2Chr&city=austin-us&level=senior&mode=remote&posted=3d&pay=1&auto_apply=1&sort=newest'
    const s = read(q)
    assert.deepEqual(read(writeState(s).toString()), s)
    assert.deepEqual(onFilters(s), ['group', 'field', 'city', 'level', 'posted', 'mode', 'pay'])
    const bad = read('country=XX&field=a%20b,<x>,ok,ok&posted=9y&pay=yes', 'EU')
    assert.deepEqual([bad.country, bad.field, bad.posted, bad.pay], ['EU', ['ok'], '', false])
})

test('every address the page can make is one the API accepts', () => {
    for (const q of ['', 'q=java&field=software&level=none&type=full_time', 'country=EU&company=harbor-steel-inc&auto_apply=1&posted=24h']) {
        const f = sent(apiFilters(read(q)))
        const sort = sortOf(read(q))
        assert.equal(parseSort({ sort }, parseFilters(f)), sort, q)
        assert.equal(parseFirst({ sort, first: 'finance' }, sort), sort === 'office' ? 'finance' : undefined)
    }
})

test('tech and office jobs, or the own profession, come first by default', () => {
    const { fields } = JSON.parse(readFileSync(new URL('../config/roleCatalog.json', import.meta.url), 'utf8'))
    assert.deepEqual(Object.keys(FIELD_GROUP).sort(), fields.map((f) => f.id).sort(), 'every profession has a kind of work')
    assert.equal(sortOf(read('')), 'office')
    assert.equal(sortsFor({ ...read(''), mine: 'finance' })[0][1], 'Your profession first')
    for (const q of ['sort=newest', 'field=healthcare', 'group=other', 'field=hr&sort=best']) assert.equal(sortOf(read(q)), 'newest', q)
    assert.equal(sortOf(read('q=nurse')), 'best')
})

test('turning filters on and off', () => {
    let s = toggleValue(toggleValue(read(''), 'field', 'hr'), 'field', 'legal')
    assert.deepEqual(s.field, ['hr', 'legal'])
    s = toggleValue(toggleValue(toggleValue(s, 'field', 'hr'), 'pay', '1'), 'posted', '7d')
    assert.deepEqual([s.field, s.pay, s.posted], [['legal'], true, '7d'])
    assert.equal(clearOne(s, 'pay').pay, false)
    assert.deepEqual(onFilters(clearAll(s)), [])
    assert.equal(apiFilters(read('q=%20x%20')).q, 'x')
})

test('country before a choice comes from the clock', () => {
    for (const [z, r] of [['Asia/Kolkata', 'IN'], ['America/Chicago', 'US'], ['Europe/Berlin', 'EU'], ['Asia/Tokyo', 'IN'], [undefined, 'IN']]) assert.equal(guessRegion(z), r)
})

test('pay', () => {
    assert.equal(payText({ min: 1400000, max: 2200000, currency: 'INR' }), '₹14–22 L')
    assert.equal(payText({ min: 1400000, max: 2200000, currency: 'INR' }, true), '₹14–22 lakh')
    assert.equal(payText({ min: 12000000, max: 15000000, currency: 'INR' }), '₹1.2–1.5 Cr')
    assert.equal(payText({ min: 120000, max: 120000, currency: 'USD' }), '$120k')
    assert.equal(payText({ min: 40000, max: null, currency: 'EUR' }), 'From €40k')
    assert.equal(payText({ min: null, max: 50000, currency: 'GBP' }), 'Up to £50k')
    assert.equal(payText(null), null)
    assert.equal(payBar({ min: 1e5, currency: 'USD' }, 'IN'), null)
    const [left, width] = payBar({ min: 1000000, max: 9000000, currency: 'INR' }, 'IN')
    assert.ok(left > 0 && Math.abs(left + width - 100) < 0.001)
})

test('dates, counts, links', () => {
    const now = Date.parse('2026-12-30T12:00:00Z')
    assert.deepEqual(['2026-12-30T11:40:00Z', '2026-12-30T07:00:00Z', '2026-12-25T12:00:00Z', '2026-08-30T12:00:00Z'].map((d) => age(d, now)), ['now', '5h', '5d', '4mo'])
    assert.equal(ageLong('2026-12-29T12:00:00Z', now), '1 day ago')
    const says = (j) => posted(j, now).long
    assert.equal(says({ date_is_exact: true, posted_at: '2026-12-29T12:00:00Z', posted_before: null }), '1 day ago')
    const seen = { date_is_exact: false, posted_at: '2026-12-29T12:00:00Z' } // the day we first saw it is never called a posting date
    assert.deepEqual([{}, { posted_before: null }, { posted_before: '2026-12-02T12:00:00Z' }, { posted_before: '2026-11-30T12:00:00Z' }, { posted_before: '2026-10-01T00:00:00Z' }].map((j) => says({ ...seen, ...j })),
        ['Found 1 day ago, no posting date given', 'Found 1 day ago, no posting date given', 'Date not stated', '30+ days ago', '30+ days ago'])
    assert.equal(count(123456), '1,23,456 jobs')
    assert.equal(count(1), '1 job')
    assert.equal(webUrl('javascript:alert(1)'), null)
    assert.equal(webUrl('https://a.example/x'), 'https://a.example/x')
    assert.equal(experience({ years: 3 }), '3+ years')
    assert.equal(board('greenhouse'), 'Greenhouse')
})
