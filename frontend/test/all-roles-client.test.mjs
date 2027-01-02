import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { firstRun, guardStep, openStep, resumePath } from '../src/pages/welcome/flow.js'
import { canAdd, searchFields, searchRoles } from '../src/lib/roleSearch.js'
import { activeTab, batchCost, hasOwnChrome, homeFor, mergeTitles, reachTitles, sizeOf } from '../src/pages/apply/paths.js'
import { SETUP_GROUPS, firstOpenGroup, mustAnswer, questionsOf, startAnswers, unasked, withAnswer } from '../src/pages/apply/setupGroups.js'
import { SCHEMA_BY_KEY, isRequired, validateSetupAnswers } from '../lib/autoapply/setupOptions.js'

const cat = JSON.parse(readFileSync(new URL('../config/roleCatalog.json', import.meta.url), 'utf8'))
const row = (x) => ({ goal: 'apply', field_id: 'finance', roles: ['Financial Analyst'], years: '3-5', country: 'IN', cities: [], remote: true, ...x })

test('onboarding resumes at the first step without an answer', () => {
    assert.equal(resumePath({ row: null }), '/welcome/1')
    assert.equal(resumePath({ row: { goal: 'apply' } }), '/welcome/2')
    assert.equal(resumePath({ row: row({ roles: [] }) }), '/welcome/3')
    assert.equal(resumePath({ row: row({ years: null }) }), '/welcome/4')
    assert.equal(resumePath({ row: row() }), '/welcome/5')
    assert.equal(resumePath({ row: row(), finished: true }), '/')
    assert.equal(resumePath({ row: row(), finished: true, experience: 'all' }), '/apply')
    assert.equal(openStep(null), 1)
})

test('a deep link never skips an unanswered step, and Back to an answered one works', () => {
    assert.equal(guardStep('5', { row: { goal: 'apply' } }), '/welcome/2')
    assert.equal(guardStep('2', { row: row() }), null)
    assert.equal(guardStep('9', { row: row() }), '/welcome/5')
    assert.equal(guardStep('x', { row: null }), '/welcome/1')
    assert.equal(guardStep('start', { row: row(), finished: false }), '/welcome/5')
    assert.equal(guardStep('start', { row: row(), finished: true, experience: 'all' }), '/apply')
})

test('first run: off = nothing, new = always the questions, existing = one prompt', () => {
    const now = Date.parse('2026-12-26T00:00:00Z')
    const base = { pathname: '/', createdAt: '2026-12-25T00:00:00Z', state: { enabled: true, row: null }, now }
    assert.equal(firstRun({ ...base, state: { enabled: false } }), null)
    assert.equal(firstRun(base), 'welcome')
    assert.equal(firstRun({ ...base, promptDismissed: true, state: { enabled: true, row: { skipped_at: 'x' } } }), 'welcome', 'no way around it')
    assert.equal(firstRun({ ...base, createdAt: '2026-01-01T00:00:00Z' }), 'prompt')
    assert.equal(firstRun({ ...base, createdAt: '2026-01-01T00:00:00Z', promptDismissed: true }), null)
    assert.equal(firstRun({ ...base, state: { enabled: true, finished: true, row: row() } }), null)
    for (const pathname of ['/auth', '/welcome/2', '/apply', '/pricing', '/autoapply/buy']) assert.equal(firstRun({ ...base, pathname }), null, pathname)
})

test('role search covers all fields, own field first, and anything typed can be added', () => {
    const all = searchRoles(cat.fields, 'analyst', { fieldId: 'finance' })
    assert.ok(all.length > 3)
    assert.equal(all[0].field, 'finance')
    assert.ok(new Set(all.map((r) => r.field)).size > 1)
    assert.equal(canAdd(cat.fields, 'Zebra Groomer', []), 'Zebra Groomer')
    assert.ok(!canAdd(cat.fields, 'Zebra Groomer', ['zebra groomer']))
    assert.ok(!canAdd(cat.fields, cat.fields[3].roles[0].toUpperCase(), []))
    assert.ok(searchFields(cat.fields, 'fin').some((f) => f.id === 'finance'))
    // every catalogue role can be found by its own name
    for (const f of cat.fields) for (const r of f.roles) assert.ok(searchRoles(cat.fields, r, { fieldId: null }).some((h) => h.role === r), `${f.id}: ${r}`)
})

test('routing: all-roles accounts land on /apply, nobody else moves', () => {
    const all = { enabled: true, experience: 'all' }
    assert.equal(homeFor('/', all), '/apply')
    assert.equal(homeFor('/autoapply', all), '/apply')
    assert.equal(homeFor('/autoapply/needs-you', all), null)
    assert.equal(homeFor('/', { enabled: true, experience: 'tech' }), null)
    assert.equal(homeFor('/', { enabled: false, experience: 'all' }), null)
    assert.equal(homeFor('/', undefined), null)
    for (const p of ['/welcome', '/welcome/3', '/apply', '/apply/me', '/preview/landing']) assert.ok(hasOwnChrome(p), p)
    for (const p of ['/', '/applyx', '/autoapply', '/pricing']) assert.ok(!hasOwnChrome(p), p)
    assert.deepEqual(['/apply', '/apply/', '/apply/needs', '/apply/wallet', '/apply/setup', '/apply/batch/1'].map(activeTab), ['home', 'home', 'applications', 'wallet', 'me', 'home'])
})

test('the router has every new route and serves the landing page at /, with no jobs pages', () => {
    const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
    const routes = readFileSync(new URL('../src/newui/routes.jsx', import.meta.url), 'utf8')
    for (const p of ['/welcome', '/welcome/:step', '/apply/*']) assert.ok(routes.includes(`path="${p}"`), p)
    assert.match(app, /path="\/" element=\{<StartPage><LandingPage \/><\/StartPage>\}/)
    assert.doesNotMatch(app, /JobsPage|path="\/jobs/)
    for (const f of ['welcome/WelcomePage', 'apply/ApplyApp']) assert.match(readFileSync(new URL(`../src/pages/${f}.jsx`, import.meta.url), 'utf8'), /<AllRolesGate/, f)
    // the catalogue stays out of the main bundle
    for (const f of ['src/App.jsx', 'src/lib/allRoles.js', 'src/lib/roleSearch.js', 'src/pages/welcome/WelcomePage.jsx']) assert.doesNotMatch(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /^import .*roleCatalog\.json/m, f)
})

test('batch cost and size', () => {
    assert.deepEqual(batchCost({ size: 50, ratePaise: 2500, balancePaise: 40000, minStartPaise: 2500 }), { cost: 125000, add: 85000, canStart: true })
    assert.deepEqual(batchCost({ size: 25, ratePaise: 2500, balancePaise: 100000 }), { cost: 62500, add: 0, canStart: true })
    assert.equal(batchCost({ size: 25, ratePaise: 2500, balancePaise: 0 }).canStart, false)
    assert.equal(sizeOf('50'), 50)
    assert.equal(sizeOf('7'), 7)
    for (const v of ['0', '101', '2.5', 'x', null]) assert.equal(sizeOf(v), 25, String(v))
    // never less than the smallest top-up, and nothing when the wallet covers it
    assert.equal(batchCost({ size: 1, ratePaise: 3000, balancePaise: 0, minTopupPaise: 50000 }).add, 50000)
    assert.equal(batchCost({ size: 50, ratePaise: 3000, balancePaise: 30000, minTopupPaise: 50000 }).add, 120000)
    assert.equal(batchCost({ size: 10, ratePaise: 3000, balancePaise: 30000, minTopupPaise: 50000 }).add, 0)
})

test('a better title list adds names and never removes a row or a tick', () => {
    const cur = [{ t: 'Accountant', kind: 'same', on: false }, { t: 'My Own', kind: 'same', on: true }]
    const next = [{ t: 'accountant', kind: 'same', on: true }, { t: 'Audit Associate', kind: 'close', on: false }]
    assert.deepEqual(mergeTitles(cur, next), [...cur, next[1]])
    assert.equal(mergeTitles(cur, [next[0]]), cur, 'nothing new: same list, no re-render')
    assert.equal(mergeTitles(cur, Array.from({ length: 40 }, (_, i) => ({ t: `T${i}`, kind: 'close', on: false }))).length, 25)
    assert.deepEqual(reachTitles(mergeTitles(cur, next)), ['My Own', 'Audit Associate'])
})

test('setup asks every required question once and starts at the first open screen', () => {
    const keys = SETUP_GROUPS.flatMap((g) => g.keys)
    assert.equal(new Set(keys).size, keys.length)
    for (const [k, q] of SCHEMA_BY_KEY) if (isRequired(q, {})) assert.ok(keys.includes(k), k)
    assert.ok(keys.includes('fields.linkedin'))
    assert.equal(firstOpenGroup({}), 'you')
    const v = Object.fromEntries([...SCHEMA_BY_KEY.keys()].map((k) => [k, 'x']))
    assert.equal(firstOpenGroup(v), 'finish')
    assert.equal(firstOpenGroup(v, { done: true }), 'you')
    assert.equal(firstOpenGroup({ ...v, 'fields.school': '' }), 'study')
    assert.equal(firstOpenGroup({ ...v, 'facts.disciplinary_action': '' }), 'forms') // must be stated, never assumed
    assert.ok(!questionsOf(SETUP_GROUPS.find((g) => g.id === 'work'), { 'facts.currently_employed': 'no' }).some((q) => q.key === 'fields.current_company'))
})

test('an empty LinkedIn answer is accepted once it is stored as "no profile"', () => {
    assert.ok(validateSetupAnswers({ 'facts.has_linkedin': 'yes' }).errors['fields.linkedin'])
    assert.ok(!validateSetupAnswers({ 'facts.has_linkedin': 'no' }).errors['fields.linkedin'])
})

test('setup outside India: no Indian state, PIN code or nationality, and the state is still saved', () => {
    const home = SETUP_GROUPS.find((g) => g.id === 'home')
    const keys = (v) => questionsOf(home, v).map((q) => q.key)
    const us = startAnswers({ 'fields.country': 'United States', 'facts.nationality': 'indian' })
    assert.ok(!keys(us).includes('fields.state') && !keys(us).includes('fields.postal_code'))
    assert.equal(us['facts.nationality'], '')
    assert.equal(unasked('fields.state', us), 'Outside India')
    assert.equal(startAnswers({ ...us, 'facts.nationality': 'indian' }, { 'facts.nationality': 'indian' })['facts.nationality'], 'indian', 'their own answer stays')
    const india = startAnswers({ 'fields.country': 'India', 'facts.nationality': 'indian', 'facts.disciplinary_action': 'no' })
    assert.ok(keys(india).includes('fields.state') && keys(india).includes('fields.postal_code'))
    assert.equal(india['facts.nationality'], 'indian')
    assert.equal(india['facts.disciplinary_action'], '', 'never pre-filled')
    // moving abroad and back leaves no answer that does not fit
    const lived = { ...india, 'fields.state': 'Karnataka', 'fields.city': 'Bengaluru' }
    const away = withAnswer(lived, 'fields.country', 'Germany')
    assert.equal(away['fields.city'], '')
    assert.equal(withAnswer(away, 'fields.country', 'India')['fields.state'], '')
    assert.equal(withAnswer(lived, 'fields.state', 'Kerala')['fields.city'], '')
    assert.equal(withAnswer(lived, 'fields.state', 'Karnataka')['fields.city'], 'Bengaluru')
})

test('setup asks for the date of birth: no form that needs it goes through without', () => {
    assert.ok(mustAnswer(SCHEMA_BY_KEY.get('facts.date_of_birth'), {}))
})
