// The first questions (/welcome): steps, answers, the jobs they mean, and what a resume fills in. Run: npm test
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as o from '../src/newui/pages/onboarding/answers.js'
import { readState } from '../src/newui/pages/jobs/state.js'
import { validateStep } from '../lib/autoapply/onboardingData.js'

const a = (x) => ({ ...o.EMPTY, ...x })
const acc = a({ roles: ['Accountant'], field: 'finance', years: '3-5' })

test('steps: old numbered links still open the right one, and a visit goes on at the first missing answer', () => {
    assert.deepEqual(['3', '4', 'places', 'x', undefined].map(o.stepOf), ['work', 'places', 'places', null, null])
    assert.equal(o.openStep(o.fromRow(null)), 'work')
    assert.equal(o.openStep(a({ roles: ['Accountant'], field: 'finance' })), 'experience')
    assert.equal(o.openStep(o.fromRow({ roles: ['Accountant'], field_id: 'finance', years: '0', country: 'US' })), 'places')
})

test('every profession is offered once, office and tech first', () => {
    const ids = o.FIELD_GROUPS.flatMap(([, list]) => list.map((f) => f.id))
    const cat = JSON.parse(readFileSync(new URL('../config/roleCatalog.json', import.meta.url), 'utf8'))
    assert.deepEqual([...ids].sort(), cat.fields.map((f) => f.id).sort())
    assert.equal(new Set(ids).size, ids.length)
})

test('job titles: at most five, the first one decides the profession, unknown ones ask', () => {
    let x = o.toggleRole(o.EMPTY, 'Accountant', 'finance')
    assert.equal(x.field, 'finance')
    for (const r of ['Recruiter', 'Product Manager', 'Data Analyst', 'Nurse', 'Driver']) x = o.toggleRole(x, r)
    assert.equal(x.roles.length, o.MAX_ROLES)
    x = o.toggleRole(x, 'accountant')
    assert.deepEqual([x.roles[0], x.field], ['Recruiter', 'hr'])
    assert.equal(o.toggleRole(o.EMPTY, 'Zebra Groomer').field, null)
    assert.equal(o.fieldOfRole('Payroll Accountant'), 'finance')
    const chosen = { ...o.toggleRole(o.EMPTY, 'Zebra Groomer'), field: 'trades' }
    assert.equal(o.toggleRole(chosen, 'Driver').field, 'trades')
})

test('the server takes what the steps send', () => {
    for (const [years] of o.YEARS) for (const [country] of o.COUNTRIES) {
        assert.deepEqual(validateStep(4, { years, country, cities: o.BIG_CITIES[country].slice(0, o.MAX_CITIES), remote: false }).errors, {})
    }
    assert.ok(o.okCity('St. Gallen') && !o.okCity('Remote') && !o.okCity('12345'))
    assert.equal(o.cityName(' bangalore '), 'Bengaluru')
})

test('searches: titles, then profession, then the whole country; adverts that state nothing stay in', () => {
    const plans = o.plansFor({ ...acc, cities: ['Pune', 'Nowhere'] }, { Pune: 'pune-in', Nowhere: null })
    assert.deepEqual(plans.map((p) => p.id), ['roles', 'fields', 'wide'])
    assert.deepEqual(plans[0].filters, { country: 'IN', city: ['pune-in', 'none'], level: ['mid', 'senior', 'none'], role: ['accountant'] })
    assert.deepEqual([plans[0].where, plans[2].where], ['Pune', 'India'])
    assert.deepEqual(o.plansFor({ ...acc, remote: false })[0].filters.mode, ['onsite', 'hybrid', 'none'])
    assert.equal(o.plansFor(a({ roles: ['Zebra Groomer'], field: 'trades' }))[0].filters.q, 'Zebra Groomer')
    assert.deepEqual(o.plansFor(o.EMPTY).map((p) => p.filters.country), ['IN'])
})

test('the number belongs to the list that opens, and places are only given up when they have nothing', async () => {
    const plans = o.plansFor({ ...acc, cities: ['Pune'] }, { Pune: 'pune-in' })
    const run = (...n) => { let i = 0; return o.pickPlan(plans, async () => n[i++]) }
    assert.deepEqual([(await run(12)).id, (await run(12)).total], ['roles', 12])
    const some = await run(3, 7, 900)
    assert.deepEqual([some.id, some.total, some.exact], ['fields', 7, 3])
    assert.deepEqual([(await run(0, 0, 900)).id, (await run(0, 0, 0)).total], ['wide', 0])
    const s = readState(new URL(`http://x${o.jobsLink(plans[0].filters)}`).searchParams, 'US')
    assert.deepEqual([s.country, s.role, s.city, s.level], ['IN', ['accountant'], ['pune-in', 'none'], ['mid', 'senior', 'none']])
})

test('a resume fills what is empty and changes nothing else', () => {
    const r = o.fromResume({ current_title: 'chartered accountant', total_experience_years: 7.5, location: 'Bangalore, Karnataka, India' })
    assert.deepEqual(r, { role: 'Chartered Accountant', years: '6-9', city: 'Bengaluru', country: 'IN' })
    const full = o.fillFrom(o.EMPTY, r)
    assert.deepEqual([full.roles, full.field, full.years, full.cities], [['Chartered Accountant'], 'finance', '6-9', ['Bengaluru']])
    assert.deepEqual(o.fillFrom({ ...acc, cities: ['Pune'] }, r), { ...acc, cities: ['Pune'] })
    assert.deepEqual(o.fromResume({}), { role: null, years: null, city: null, country: null })
    assert.deepEqual([o.bandOf(0), o.bandOf(2.9), o.bandOf(10), o.bandOf(null)], ['0', '1-2', '10+', null])
})
