// The profile page: what it shows as missing, and exactly what a save sends. Run: npm test
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import * as M from '../src/newui/pages/profile/model.js'

const ME = {
    resume_path: 'u/resume.pdf',
    prefs: { titles: ['Accountant'], locations: ['Pune', 'Remote'], apply_country: 'IN', min_score: 20 },
    profile: { name: 'Asha Example', summary: 'Keeps books.', skills: ['Excel'], experience: [{ company: 'Northfield', title: 'Accountant', start: '2022-05', end: '', current: true }], education: [] },
}
const SAVED = { 'fields.first_name': 'Asha', 'fields.last_name': 'Example', 'fields.phone': '+91 98765 43210', 'fields.city': 'Pune', 'fields.state': 'Maharashtra', 'fields.country': 'India' }
const ROW = { enabled: true, finished: true, row: { roles: ['Accountant'], years: '3-5', country: 'IN', cities: ['Pune'], remote: true } }
const open = (x = {}) => { const o = { me: ME, saved: SAVED, onboarding: ROW, ...x }; return { ...o, from: M.readAll(o) } }

test('what job forms ask for and nobody answered is missing; a usual answer is not', () => {
    const o = open()
    const miss = M.missingAnswers(o.from)
    for (const k of ['facts.date_of_birth', 'facts.expected_ctc_lpa']) assert.ok(miss.includes(k), k)
    assert.ok(!miss.includes('fields.first_name'))
    for (const k of M.DIVERSITY) assert.ok(!miss.includes(k), k)
    assert.deepEqual(M.missingRest(ME, o.from), [])
    assert.deepEqual(M.missingRest({ prefs: {} }, { titles: [], locations: [] }), ['resume', 'titles', 'locations'])
})

test('an untouched contact form sends no typed answer, and a change sends only itself', () => {
    const o = open()
    const keys = ['fields.first_name', 'fields.last_name', 'fields.phone', 'fields.city', 'fields.state']
    assert.equal(M.hasWork(M.buildSave(o.from, o, { keys })), false)
    const s = M.buildSave({ ...o.from, a: { ...o.from.a, 'fields.city': 'Nashik' } }, o, { keys })
    assert.deepEqual(s.errors, {})
    assert.deepEqual(s.answers, { 'fields.city': 'Nashik' })
    assert.equal(s.profile, undefined)
    assert.equal(s.prefs, undefined)
})

test('a needed answer cannot be emptied, and a wrong one is not sent', () => {
    const o = open()
    const s = M.buildSave({ ...o.from, a: { ...o.from.a, 'fields.first_name': '' } }, o, { keys: ['fields.first_name'] })
    assert.ok(s.errors['fields.first_name'])
    const link = M.buildSave({ ...o.from, a: { ...o.from.a, 'facts.has_linkedin': 'yes', 'fields.linkedin': 'not a link' } }, o, { keys: ['facts.has_linkedin', 'fields.linkedin'] })
    assert.ok(link.errors['fields.linkedin'])
})

test('job preferences are saved together with the first questions, and undo puts both back', () => {
    const o = open()
    const d = { ...o.from, titles: ['Accountant', 'Auditor'], locations: ['Pune', 'Mumbai'] }
    const s = M.buildSave(d, o, { parts: ['prefs'] })
    assert.deepEqual(s.prefs, { titles: d.titles, locations: d.locations, apply_country: 'IN' })
    assert.deepEqual(s.onboarding, [{ step: 3, roles: d.titles }, { step: 4, years: '3-5', country: 'IN', cities: ['Pune', 'Mumbai'], remote: false }])
    const u = M.undoOf(s, o)
    assert.deepEqual(u.prefs, { titles: ['Accountant'], locations: ['Pune', 'Remote'], apply_country: 'IN' })
    assert.deepEqual(u.onboarding, [{ step: 3, roles: ['Accountant'] }, { step: 4, years: '3-5', country: 'IN', cities: ['Pune'], remote: true }])
    const none = M.buildSave({ ...o.from, titles: [], locations: [] }, o, { parts: ['prefs'] })
    assert.ok(none.errors.titles && none.errors.locations)
})

test('roles and places chosen in the first questions show here before anything is saved', () => {
    const all = M.readAll({ me: { prefs: {} }, onboarding: ROW })
    assert.deepEqual([all.titles, all.locations, all.country], [['Accountant'], ['Pune', 'Remote'], 'IN'])
})

test('"anywhere" and single places exclude each other', () => {
    const d = { country: 'IN', locations: ['Pune'] }
    const any = M.withCountry({ country: 'US', locations: [] }, 'IN').locations[0]
    assert.deepEqual(M.withPlaces(d, ['Pune', any]).locations, [any])
    assert.deepEqual(M.withPlaces({ country: 'IN', locations: [any] }, [any, 'Pune']).locations, ['Pune'])
})

test('a saved job list keeps everything else in the profile, and blank rows are dropped', () => {
    const o = open()
    const d = M.tidy({ ...o.from, experience: [...o.from.experience, { ...M.BLANK_JOB }, { ...M.BLANK_JOB, title: 'Clerk', company: 'Mill', start: '2019-01', end: '2020-01' }] })
    assert.equal(d.experience.length, 2)
    const s = M.buildSave(d, o, { parts: ['experience'] })
    assert.deepEqual(s.errors, {})
    assert.equal(s.profile.summary, 'Keeps books.')
    assert.deepEqual(s.profile.skills, ['Excel'])
    assert.equal(s.profile.experience.length, 2)
})

test('a resume never replaces an answer by itself: it lists what differs and what is new', () => {
    const o = open()
    const r = M.resumeDiff(o.from, SAVED, ME, { first_name: 'Asha', phone: '+91 91234 56789', skills: ['Excel', 'Tally'], experience: [{ company: 'Mill', title: 'Clerk', start: '2019-01', end: '2020-01' }] })
    assert.ok(r.differs.some((x) => x.id === 'fields.phone'))
    assert.deepEqual(r.fresh.map((x) => x.id).sort(), ['experience.0', 'skills'])
    const d = r.fresh.reduce((v, x) => x.apply(v), o.from)
    assert.equal(d.a['fields.phone'], SAVED['fields.phone'])
    assert.deepEqual(d.skills, ['Excel', 'Tally'])
})

test('one profile for everybody: no practice, referral or company check, nothing kept on the device', () => {
    const dir = new URL('../src/newui/pages/profile/', import.meta.url)
    const code = [new URL('../src/newui/pages/Profile.jsx', import.meta.url), ...readdirSync(dir).map((f) => new URL(f, dir))].map((u) => readFileSync(u, 'utf8')).join('\n')
    assert.doesNotMatch(code, /\b(dsa|lld|hld|streak|leetcode|referrals?|readiness|user_progress)\b/i)
    assert.doesNotMatch(code, /(local|session)Storage/)
    assert.doesNotMatch(code, /one-time code|verification code|\botp\b/i)
})
