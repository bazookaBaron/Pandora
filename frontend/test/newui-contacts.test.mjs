// The Contacts page without a browser: address, search choices, and who is put at which position. Run: node --test test/newui-contacts.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { FIELDS as SERVER, TYPES as SERVER_TYPES, familiesOf } from '../lib/leads.js'
import { payText } from '../src/newui/pages/jobs/format.js'
import { groupOf } from '../src/newui/nav.js'
import { apiFilters, choose, contactFields, FIELDS, jobFields, jobsLink, kinds, mailto, payRows, positions, readState, signField, suggestions, TYPES, writeState } from '../src/newui/pages/contacts/model.js'
import catalog from '../config/roleCatalog.json' with { type: 'json' }

const P = (q) => new URLSearchParams(q)
const person = (id, fields, x = {}) => ({ id, shared: false, fields: fields.map((f) => ({ id: f, label: FIELDS[f] })), fields_basis: fields.length ? 'contact' : null, ...x })
const job = (title, field, x = {}) => ({ key: title, title, role: null, field: field && { value: field, label: field }, ...x })

test('the same professions and types as the server', () => {
    assert.deepEqual([FIELDS, TYPES], [SERVER, SERVER_TYPES])
    for (const { id } of catalog.fields) assert.deepEqual(contactFields(id), familiesOf(id) || [], id)
    assert.ok(Object.keys(FIELDS).every((f) => catalog.fields.some((c) => c.id === signField(f)) && groupOf(signField(f))))
    assert.deepEqual([jobFields('devops_cloud'), jobFields('hardware')], [['devops_it'], []])
})

test('address: kept both ways, bad values dropped, one company by its slug', () => {
    const s = readState(P('country=US&field=sales&role=Nurse&type=hr&company=Acme&at=acme&open=1&sort=name'))
    assert.deepEqual(readState(writeState(s)), s)
    assert.deepEqual(apiFilters(s), { country: 'US', field: 'sales', role: 'Nurse', type: 'hr', company_slug: 'acme', open: '1' })
    assert.deepEqual(readState(P('country=XX&field=constructor&type=boss&sort=email&at=a%20b'), 'IN'), { country: 'IN', field: '', role: '', type: '', company: '', at: '', open: false, sort: 'jobs' })
    assert.equal(apiFilters(readState(P('country=ALL'))).country, '')
})

test('search: says what each choice does', () => {
    const list = suggestions('sale', [{ id: 'sales-co', label: 'Sales Co' }])
    assert.deepEqual([list[0].kind, list.at(-1).kind, list.at(-2).v], ['field', 'company', 'sales-co'])
    assert.equal(suggestions('  ').length, 0)
    const s = readState(P('company=x'))
    assert.deepEqual([choose(s, list[0]).field, choose(s, list[0]).company], ['sales', ''])
    assert.deepEqual([choose(s, list.at(-2)).at, choose(s, list.at(-2)).company], ['sales-co', 'Sales Co'])
})

test('only contacts whose own fields are known are put at a position', () => {
    const contacts = [{ id: 1, shared: true, fields: [], fields_basis: null }, person(2, ['sales']), person(3, ['sales'], { fields_basis: 'company' }), person(4, ['legal']), person(5, [])]
    const r = positions({ contacts, jobs: [job('Clerk', null), job('Sales Lead', 'sales'), job('Cook', 'hospitality')], hiring: [{ id: 'sales', label: 'Sales', n: 9 }, { id: 'legal', label: 'Legal', n: 2 }] })
    assert.deepEqual(r.everyone.map((c) => c.id), [1, 3, 5])
    assert.deepEqual(r.positions.map((p) => [p.title, p.jobs.length, p.who.map((c) => c.id), p.n]), [['Sales Lead', 1, [2], undefined], ['Clerk', 1, [], undefined], ['Cook', 1, [], undefined], ['Legal', 0, [4], 2]])
})

test('jobs with one role are one position; without a job list the professions are shown', () => {
    const role = { value: 'nurse', label: 'Nurse' }
    assert.deepEqual(positions({ jobs: [job('Night nurse', 'healthcare', { role }), job('Ward nurse', null, { role })] }).positions.map((p) => [p.title, p.jobs.length, p.field]), [['Nurse', 2, 'healthcare']])
    assert.deepEqual(positions({ hiring: [{ id: 'sales', label: 'Sales', n: 9 }], contacts: [person(2, ['sales'])] }).positions.map((p) => [p.title, p.n, p.who.length]), [['Sales', 9, 1]])
})

test('pay keeps its source, and an estimate says so', () => {
    const p = (field, kind, x) => ({ field, field_label: FIELDS[field], country: 'IN', currency: 'INR', low: 1e6, high: 2e6, kind, label: `${kind} words`, ...x })
    const rows = payRows([p('hr', 'estimate'), p('sales', 'advert'), p('legal', 'advert', { label: null })], [{ id: 'sales' }], payText)
    assert.deepEqual(rows.map((r) => [r.field, r.text, r.guess, r.label]), [['sales', '₹10–20 L', false, 'advert words'], ['hr', 'About ₹10–20 L', true, 'estimate words']])
})

test('words and links', () => {
    assert.deepEqual([kinds({ contacts: 3, shared: 1 }), kinds({ contacts: 1, shared: 1 }), kinds({ contacts: 1, shared: 0 }), kinds({ contacts: 2, shared: 2 })], ['Shared mailbox, 2 people', 'Shared mailbox', '1 person', '2 shared mailboxes'])
    assert.equal(jobsLink('acme', 'ALL', { key: 'k', country: 'DE' }), '/jobs?country=EU&company=acme&job=k')
    assert.equal(jobsLink('acme', 'IN'), '/jobs?country=IN&company=acme')
    const m = mailto({ email: 'a&b@x.example', name: 'Roe, Mary', company: 'A&B', job: 'Cook', me: 'Asha' })
    assert.ok(m.startsWith('mailto:a%26b@x.example?subject=Cook%2C%20Asha&body=Hello%20Mary%2C'), m)
})
