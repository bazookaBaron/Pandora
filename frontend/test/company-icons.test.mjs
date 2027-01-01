// Company icons: the map from the database, the domain from a job's own address, the favicon route, the letter tile, sql/86.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import express from 'express'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { addIcons, createCompanyIcons, createIconRouter } from '../lib/companyIcons.js'
import { cleanDomain, isJobBoard, mainDomain, namedLike, ownSite } from '../lib/companySite.js'
import { createLeadsService } from '../lib/leads.js'

const closers = []
after(async () => { for (const c of closers) await c() })
const quiet = { log() {}, warn() {} }

/** Stands in for supabase: answers pages of rows, counts the reads. */
const dbOf = (rows) => {
    const db = { reads: 0, rows, schema: (s) => { assert.equal(s, 'crawler'); return { from: (t) => { assert.equal(t, 'company'); const q = { select: () => q, or: () => q, order: () => q, range: async (a, z) => { db.reads++; if (db.rows instanceof Error) return { data: null, error: db.rows }; return { data: db.rows.slice(a, z + 1), error: null } } }; return q } } } }
    return db
}

test("the domain comes from the employer's own career site", () => {
    const own = (url, company, slug) => ownSite(url, { company, slug })
    assert.equal(own('https://careers.ey.com/ey/job/Pune/1/', 'ey', 'ey'), 'ey.com')
    assert.equal(own('https://careers.ey.com/ey/job/Pune/1/', 'Ernst & Young', 'ernst-young'), 'ey.com')
    assert.equal(own('https://jobs.bt.com/BTGroup/job/2/', 'BT', 'bt'), 'bt.com')
    assert.equal(own('https://careers.tatamotors.com/job/3', 'Tata Motors', 'tata-motors'), 'tatamotors.com')
    assert.equal(own('https://careers.kotak.com/4', 'Kotak Mahindra Bank', 'kotak-mahindra-bank'), 'kotak.com')
    assert.equal(own('https://www.amazon.jobs/en/jobs/5', 'Amazon', 'amazon'), 'amazon.jobs')
    assert.equal(own('https://careers.acme.co.in/6', 'Acme Ltd', 'acme'), 'acme.co.in')
    assert.equal(own('https://jobs.acme.co.uk/7', 'Acme', 'acme'), 'acme.co.uk')
    assert.equal(own('https://careers.acme.com.au/8', 'Acme Pty', 'acme'), 'acme.com.au')
    assert.deepEqual([mainDomain('a.b.co.uk'), mainDomain('co.uk'), mainDomain('x.de'), mainDomain('localhost')], ['b.co.uk', '', 'x.de', ''])
})

test('job boards and other hosts never give a domain, even when the name fits', () => {
    for (const host of ['boards.greenhouse.io', 'jobs.lever.co', 'jobs.ashbyhq.com', 'acme.wd3.myworkdayjobs.com', 'acme.fa.em2.oraclecloud.com', 'acme.eightfold.ai', 'acme.phenompeople.com', 'career5.successfactors.eu', 'acme.jobs2web.com', 'acme.keka.com',
        'apply.workable.com', 'careers-acme.icims.com', 'jobs.smartrecruiters.com', 'acme.zohorecruit.com', 'acme.zohorecruit.in', 'acme.darwinbox.in', 'acme.darwinbox.com', 'acme.turbohire.co', 'www.linkedin.com', 'acme.s3.amazonaws.com', 'acme.recruitee.com', 'acme.teamtailor.com', 'acme.pinpointhq.com', 'acme.bamboohr.com', 'acme.github.io']) {
        assert.ok(isJobBoard(host), host)
        for (const company of ['Acme', mainDomain(host).split('.')[0]]) assert.equal(ownSite(`https://${host}/jobs/1`, { company, slug: company.toLowerCase() }), null, host)
    }
    // some other site: unsure, so the letter
    assert.equal(ownSite('https://jobs.someagency.com/1', { company: 'Acme', slug: 'acme' }), null)
    assert.equal(ownSite('https://careers.delta.com/1', { company: 'Deltona Health', slug: 'deltona-health' }), null)
    for (const bad of [null, '', 'nonsense', 'javascript:alert(1)', 'https://10.0.0.1/x', 'https://localhost/x', 'ftp://acme.com']) assert.equal(ownSite(bad, { company: 'Acme' }), null)
    assert.ok(!namedLike('data.com', { company: 'Datadog' }) && !namedLike('ab.com', { company: '' }))
    assert.deepEqual([cleanDomain('https://www.Acme.com/x'), cleanDomain('acme.lever.co'), cleanDomain('acme'), cleanDomain('a.b/../..')], ['acme.com', '', '', ''])
})

test('the map: pages, cleaning, refresh; a failed read keeps the old values', async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => ({ slug: `c${i}`, domain: `c${i}.com` }))
    rows.push({ slug: 'pic', icon_url: 'https://cdn.example/i.webp', logo_url: 'https://cdn.example/l.svg' }, { slug: 'web', website: 'https://www.web.co.in/' }, { slug: 'none', icon_url: 'data:x', domain: 'x.lever.co' })
    const db = dbOf(rows)
    const icons = createCompanyIcons({ db, log: quiet })
    assert.equal(icons.of('c1'), null, 'nothing before the first read, and no waiting')
    const [a, b] = await Promise.all([icons.refresh(), icons.refresh()])
    assert.ok(a && b && db.reads === 3, 'one read at a time')
    assert.deepEqual([icons.of('c1000'), icons.of('pic'), icons.of('web'), icons.of('none'), icons.of(undefined)],
        [{ logo: null, domain: 'c1000.com' }, { logo: 'https://cdn.example/i.webp', domain: null }, { logo: null, domain: 'web.co.in' }, null, null])
    db.rows = new Error('down'); assert.equal(await icons.refresh(), false); assert.ok(icons.of('pic'))
    db.rows = []; await icons.refresh(); assert.ok(icons.of('pic'))
})

test('without a database nothing breaks', async () => {
    const icons = createCompanyIcons({ db: new Proxy({}, { get() { throw new Error('no keys') } }), log: quiet })
    icons.start(); closers.push(icons.stop)
    assert.equal(await icons.refresh(), false)
    assert.deepEqual(addIcons(icons, { jobs: [{ company: 'BT', company_slug: 'bt', url: 'https://jobs.bt.com/1' }, { company: 'Acme', company_slug: 'acme', own_site: null }] }).jobs.map((j) => [j.companyLogo, j.companyDomain]), [[null, 'bt.com'], [null, null]])
})

test('every kind of job answer gets both fields; kept answers are not changed', () => {
    const icons = { of: (s) => ({ 'acme-co': { logo: 'https://cdn.example/a.png', domain: 'acme.com' }, ey: { logo: null, domain: 'ey.com' } })[s] || null }
    const body = Object.freeze({ total: 2, jobs: Object.freeze([Object.freeze({ company: 'Acme & Co', company_slug: 'acme-co', own_site: 'acme.jobs' })]), close_matches: [{ company: 'BT', company_slug: 'bt', own_site: 'bt.com' }], items: [{ company: 'EY', company_slug: 'ey' }], job: { company: 'Unknown Mills', company_slug: 'unknown-mills', url: 'https://jobs.lever.co/x' } })
    const out = addIcons(icons, body)
    assert.deepEqual(out.jobs, [{ company: 'Acme & Co', company_slug: 'acme-co', companyLogo: 'https://cdn.example/a.png', companyDomain: 'acme.com' }])
    assert.deepEqual([out.close_matches[0].companyDomain, 'own_site' in out.close_matches[0], out.items[0].companyDomain, out.job.companyDomain, out.total], ['bt.com', false, 'ey.com', null, 2])
    // a saved job has only the stored name and the address
    assert.equal(addIcons(icons, { jobs: [{ company: 'EY', url: 'https://x.example/1' }] }).jobs[0].companyDomain, 'ey.com')
    assert.deepEqual(addIcons(icons, { error: { code: 'x' } }), { error: { code: 'x' } })
})

test('contacts: the domain is filled in, the stored logo wins', async () => {
    const icons = { of: (s) => (s === 'acme' ? { logo: 'https://cdn.example/map.png', domain: 'acme.com' } : null) }
    const row = (slug, logo) => ({ slug, name: slug, logo, contacts: 1, shared: 0, open_jobs: 1, hiring: [], pay: [] })
    const db = { rpc: async (n) => ({ data: n === 'lead_companies' ? { total: 3, contacts: 3, rows: [row('acme', null), row('acme', 'https://cdn.example/db.png'), row('other', null)] } : 0 }) }
    const { rows } = await createLeadsService({ db, env: {}, icons }).companies('u', {}, 'jobs', 1, 25)
    assert.deepEqual(rows.map((r) => [r.company.logo, r.company.domain]), [['https://cdn.example/map.png', 'acme.com'], ['https://cdn.example/db.png', 'acme.com'], [null, null]])
})

test('favicon route: the globe of an unknown site is no picture, www is tried, answers are kept', async () => {
    const asked = []
    const png = Buffer.from('89504e470d0a1a0a', 'hex')
    const fake = async (u) => {
        const d = new URL(new URL(u).searchParams.get('domain_url')).hostname; asked.push(d)
        if (d === 'down.com') throw new Error('timeout')
        const body = d === 'html.com' ? ['<html>', 'text/html'] : [png, 'image/png']
        return new Response(body[0], { status: ['ey.com', 'www.hcltech.com', 'html.com'].includes(d) ? 200 : 404, headers: { 'content-type': body[1] } }) // Google sends a globe with its 404
    }
    const s = await new Promise((ok) => { const x = express().use('/i', createIconRouter({ fetch: fake })).listen(0, '127.0.0.1', () => ok(x)) })
    closers.push(() => s.close())
    const get = async (d) => { const r = await fetch(`http://127.0.0.1:${s.address().port}/i/${d}`); return [r.status, r.headers.get('cache-control'), (await r.arrayBuffer()).byteLength] }
    assert.deepEqual(await get('ey.com'), [200, 'public, max-age=604800', 8])
    assert.deepEqual(await get('hcltech.com'), [200, 'public, max-age=604800', 8])
    assert.deepEqual(await get('nobody.com'), [204, 'public, max-age=86400', 0])
    assert.deepEqual((await get('html.com'))[0], 204)
    assert.deepEqual(await get('down.com'), [502, 'no-store', 0])
    const n = asked.length
    await get('ey.com'); await get('nobody.com')
    assert.equal(asked.length, n, 'kept')
    for (const bad of ['localhost', '127.0.0.1', 'acme.lever.co', 'a%2Fb.com', 'EY.com', 'https:%2F%2Fey.com']) assert.equal((await get(bad))[0], 404, bad)
    assert.equal(asked.length, n, 'nothing else is asked for')
})

test('the tile: letter always there, one lazy picture of a fixed size on top, no picture without a source', async () => {
    const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } })
    closers.push(() => vite.close())
    const { CoLogo } = await vite.ssrLoadModule('/src/newui/kit.jsx')
    const html = (p) => renderToStaticMarkup(createElement(CoLogo, p))
    const unknown = html({ company: 'quiet mills', slug: 'quiet-mills', size: 18 })
    assert.match(unknown, /^<span class="nui-co" style="width:18px;height:18px" aria-hidden="true">Q<\/span>$/)
    const ey = html({ company: 'EY', slug: 'ey', domain: 'ey.com', size: 30 })
    assert.match(ey, />E<img /)
    for (const part of ['src="/api/company-icon/ey.com"', 'loading="lazy"', 'width="30"', 'height="30"', 'alt=""']) assert.ok(ey.includes(part), part)
    const css = readFileSync(new URL('../src/newui/shell.css', import.meta.url), 'utf8')
    assert.match(css, /\.nui-co img \{[^}]*position: absolute;[^}]*background: #fff;[^}]*opacity: 0;/)
    assert.match(css, /\.nui-co img\.on \{ opacity: 1; \}/)
})

test('sql/86 only fills empty domains, each once, with clean domains', () => {
    const sql = readFileSync(new URL('../../sql/86_company_domains.sql', import.meta.url), 'utf8')
    const rows = [...sql.matchAll(/^ {2}\('([^']+)', '([^']+)'\)/gm)].map((m) => [m[1], m[2]])
    assert.ok(rows.length > 100 && new Set(rows.map((r) => r[0])).size === rows.length)
    for (const [slug, d] of rows) assert.ok(/^[a-z0-9-]+$/.test(slug) && cleanDomain(d) === d, `${slug} ${d}`)
    assert.match(sql, /nullif\(btrim\(c\.domain\), ''\) IS NULL AND nullif\(btrim\(c\.website\), ''\) IS NULL/)
    assert.doesNotMatch(sql, /\b(insert|delete|drop|alter)\b/i)
})
