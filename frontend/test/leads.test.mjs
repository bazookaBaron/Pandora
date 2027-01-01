// /api/leads without a database: who may call it, what is refused, and what never leaves the server.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import express from 'express'
import { createLeadsService, dailyReveals, euPersonal, familiesOf, familiesOfRole, leadsEnabled } from '../lib/leads.js'
import { createLeadsRouter } from '../routes/leads.js'

const servers = []
after(() => servers.forEach((s) => s.close()))
const auth = (req, res, next) => { if (req.headers.authorization !== 'Bearer ok') return res.status(401).json({ error: 'auth required' }); req.user = { id: 'u1' }; next() }
const row = (x) => ({
    id: 7, type: 'recruiter', shared: false, name: 'Jane D.', title: 'Recruiter', company: { slug: 'lowes', name: 'lowes', logo: null }, fields: ['sales', 'not_a_field'], country: 'US', country_basis: 'contact',
    open_jobs: 12, has_email: true, email_hint: 'j•••@l•••.com', has_linkedin: true, source: 'lca', seen_at: '2026-12-20', matched: null, revealed: false,
    pay: { field: 'sales', country: 'US', currency: 'INR', low: 1, typical: 2, high: 3, kind: 'estimate', is_range: true, samples: 12, label: 'Estimate from 12 similar companies', as_of: '2026-12-01', company_count: 9 }, ...x,
})
async function api(rpc, env = { LEADS_ENABLED: '1' }) {
    const calls = []
    const db = { rpc: async (name, args) => { calls.push([name, args]); return rpc(name, args) } }
    const app = express().use('/l', createLeadsRouter({ service: createLeadsService({ db, env }), auth, env }))
    const s = await new Promise((ok) => { const x = app.listen(0, '127.0.0.1', () => ok(x)) })
    servers.push(s)
    const call = async (path, { method = 'GET', signed = true } = {}) => {
        const r = await fetch(`http://127.0.0.1:${s.address().port}/l${path}`, { method, headers: signed ? { authorization: 'Bearer ok' } : {} })
        return { status: r.status, cache: r.headers.get('cache-control'), body: await r.json() }
    }
    return { call, calls }
}
const good = (name) => ({ error: null, data: name === 'lead_list' ? { total: 41, rows: [row()] } : name === 'lead_reveals_today' ? 3 : null })

test('switches and limits', () => {
    assert.ok(leadsEnabled({ LEADS_ENABLED: '1' }) && !leadsEnabled({}) && !euPersonal({}) && !euPersonal({ LEADS_EU_PERSONAL: 'true' }) && euPersonal({ LEADS_EU_PERSONAL: '1' }))
    assert.deepEqual([{}, { LEADS_DAILY_REVEALS: '25' }, { LEADS_DAILY_REVEALS: '0' }, { LEADS_DAILY_REVEALS: 'x' }, { LEADS_DAILY_REVEALS: '-1' }].map(dailyReveals), [10, 25, 0, 10, 10])
})

test('fields and roles are translated only when it is clear', () => {
    assert.deepEqual([familiesOf('sales'), familiesOf('devops_it'), familiesOf('trades'), familiesOf('constructor')], [['sales'], ['devops_cloud', 'it_support'], null, null])
    assert.deepEqual(familiesOfRole('Data Analyst'), ['data_ai'])
    assert.equal(familiesOfRole('zzz'), null)
    assert.equal(familiesOfRole('manager'), null, 'a manager can be in any field')
})

test('switched off, not signed in, bad input', async () => {
    assert.equal((await (await api(good, {})).call('/')).status, 404)
    const { call, calls } = await api(good)
    for (const [p, method] of [['/', 'GET'], ['/facets', 'GET'], ['/7/reveal', 'POST']]) assert.equal((await call(p, { method, signed: false })).status, 401, p)
    for (const p of ['/?country=XX', '/?type=boss', '/?type=constructor', '/?field=trades', '/?open=yes', '/?page=0', '/?limit=51', '/?limit=1e3', '/?role=a&role=b', `/?company=${'x'.repeat(81)}`, '/facets?country=us']) assert.equal((await call(p)).status, 400, p)
    for (const p of ['/0/reveal', '/abc/reveal', '/1%20or%201/reveal']) assert.equal((await call(p, { method: 'POST' })).status, 400, p)
    assert.equal(calls.length, 0)
})

test('the list: named keys only, even if the database sends more', async () => {
    const { call, calls } = await api((n) => (n === 'lead_list' ? { error: null, data: { total: 41, rows: [row({ email: 'jane@lowes.example', phone: '+1 555 010 9999', linkedin_url: 'https://x', source_url: 'https://y' })] } } : good(n)))
    const r = await call('/?field=sales&role=Data%20Analyst&company=Lowe&country=US&type=recruiter&open=1&page=2&limit=10')
    assert.equal(r.status, 200)
    assert.match(r.cache, /private.*no-store/)
    assert.doesNotMatch(JSON.stringify(r.body), /jane@|555|https:|"email"|phone|source_url|linkedin_url/)
    assert.deepEqual([r.body.total, r.body.pages, r.body.reveals], [41, 5, { limit: 10, used: 3, remaining: 7 }])
    const [x] = r.body.rows
    assert.deepEqual([x.company.name, x.source_label, x.fields, x.pay.label, x.email_hint], ["Lowe's", 'US visa filings (public)', [{ id: 'sales', label: 'Sales' }], 'Estimate from 12 similar companies', 'j•••@l•••.com'])
    assert.deepEqual(calls.find(([n]) => n === 'lead_list')[1], {
        p_user: 'u1', p_eu_personal: false, p_families: ['sales'], p_role: 'Data Analyst', p_role_families: ['data_ai'], p_company: 'Lowe', p_country: 'US', p_type: 'recruiter', p_open: true, p_limit: 10, p_offset: 10,
    })
})

test('companies: named keys only, exact company, sort', async () => {
    const one = { slug: 'lowes', name: 'lowes', logo: null, contacts: 3, shared: 1, open_jobs: 12, hiring: [{ k: 'sales', n: 9 }, { k: 'not_a_field', n: 3 }], pay: [row().pay, { ...row().pay, field: 'not_a_field' }, { ...row().pay, label: null }], email: 'jane@lowes.example', domain: 'lowes.example' }
    const { call, calls } = await api((n) => (n === 'lead_companies' ? { error: null, data: { total: 31, contacts: 90, rows: [one] } } : good(n)))
    const r = await call('/companies?country=US&field=sales&sort=contacts&page=2')
    assert.deepEqual([r.status, r.body.total, r.body.pages, r.body.contacts, r.body.reveals.remaining], [200, 31, 2, 90, 7])
    assert.deepEqual(r.body.rows, [{ company: { slug: 'lowes', name: "Lowe's", logo: null, domain: null }, contacts: 3, shared: 1, open_jobs: 12, hiring: [{ id: 'sales', label: 'Sales', n: 9 }],
        pay: [{ field: 'sales', field_label: 'Sales', country: 'US', currency: 'INR', low: 1, typical: 2, high: 3, period: 'year', kind: 'estimate', is_range: true, samples: 12, label: 'Estimate from 12 similar companies', as_of: '2026-12-01' }] }], 'a figure without its label is not sent')
    const sent = (name) => calls.findLast(([n]) => n === name)[1]
    assert.deepEqual([sent('lead_companies').p_sort, sent('lead_companies').p_offset, 'p_user' in sent('lead_companies')], ['contacts', 30, false])
    await call('/?company_slug=lowes'); assert.equal(sent('lead_list').p_company, '=lowes')
    await call('/?company=%3Dlowes'); assert.equal(sent('lead_list').p_company, 'lowes', 'typed text is never an exact company')
    for (const p of ['/companies?sort=email', '/companies?limit=51', '/?company_slug=a%20b']) assert.equal((await call(p)).status, 400, p)
    assert.equal((await call('/companies', { signed: false })).status, 401)
})

test('reveal: ok, limit, not available, and errors without details', async () => {
    let answer = { status: 'ok', used: 1, contact: { id: 7, email: 'jane@lowes.example', source: 'lca', phone: '+1 555 010 9999' } }
    const { call, calls } = await api(() => ({ data: answer, error: answer ? null : { code: 'XX000', message: 'secret detail' } }))
    const ok = await call('/7/reveal', { method: 'POST' })
    assert.deepEqual([ok.status, ok.body.contact.email, ok.body.reveals.remaining, 'phone' in ok.body.contact], [200, 'jane@lowes.example', 9, false])
    assert.deepEqual(calls[0], ['lead_reveal', { p_user: 'u1', p_contact: 7, p_limit: 10, p_eu_personal: false }])
    answer = { status: 'limit', used: 10 }
    const no = await call('/7/reveal', { method: 'POST' })
    assert.deepEqual([no.status, no.body.error.code, no.body.reveals.remaining], [429, 'daily_limit', 0])
    answer = { status: 'not_found', used: 10 }
    assert.equal((await call('/7/reveal', { method: 'POST' })).status, 404)
    answer = null
    const bad = await call('/7/reveal', { method: 'POST' })
    assert.equal(bad.status, 500)
    assert.doesNotMatch(JSON.stringify(bad.body), /secret/)
    const missing = await api(() => ({ data: null, error: { code: 'PGRST202', message: 'x' } }))
    assert.equal((await missing.call('/')).status, 503)
})
