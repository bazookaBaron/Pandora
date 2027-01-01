// sql/80 and sql/81 on a real Postgres on this computer: hold-back, removals, filters, order, no address in lists, and the
// daily limit when many reveals come at once. Skipped unless LEADS_PGTEST_DIR names a folder with the npm packages
// `embedded-postgres` and `pg` (npm i embedded-postgres pg). It starts its own server and never touches another one.
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { pathToFileURL } from 'node:url'

const DIR = process.env.LEADS_PGTEST_DIR
const sql = (f) => readFileSync(new URL(`../../sql/${f}`, import.meta.url), 'utf8')
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

describe('contacts in Postgres', { skip: DIR ? false : 'LEADS_PGTEST_DIR is not set' }, () => {
    let pg; let pool; let dir
    const q = async (text, args) => (await pool.query(text, args)).rows
    const one = async (text, args) => Object.values((await q(text, args))[0])[0]
    const list = (x = {}) => named('lead_list', { p_user: U(1), ...x })
    const named = (fn, args) => { const k = Object.keys(args); return one(`SELECT public.${fn}(${k.map((n, i) => `${n} => $${i + 1}`).join(', ')})`, Object.values(args)) }
    const reveal = (user, id, limit = 10, eu = false) => one('SELECT public.lead_reveal($1, $2, $3, $4)', [U(user), id, limit, eu])
    const ids = async (x) => (await list({ p_limit: 50, ...x })).rows.map((r) => Number(r.id))

    before(async () => {
        const req = createRequire(join(DIR, 'x.js'))
        const load = async (n) => import(pathToFileURL(req.resolve(n)).href)
        const { default: Embedded } = await load('embedded-postgres')
        dir = mkdtempSync(join(tmpdir(), 'leads-pg-'))
        const port = 20000 + Math.floor(Math.random() * 20000)
        pg = new Embedded({ databaseDir: join(dir, 'db'), user: 'postgres', password: 'local-test', port, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], postgresFlags: ['-c', 'io_method=sync'], onLog() {}, onError() {} })
        await pg.initialise(); await pg.start()
        const m = await load('pg')
        pool = new (m.default?.Pool || m.Pool)({ host: '127.0.0.1', port, user: 'postgres', password: 'local-test', database: 'postgres', max: 30 })
        await q(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE aa_worker_x; CREATE SCHEMA auth; CREATE SCHEMA crawler;
          CREATE TABLE auth.users (id uuid PRIMARY KEY);
          CREATE TABLE crawler.company (slug text PRIMARY KEY, name text NOT NULL, website text, logo_url text, icon_url text, domain text);
          CREATE TABLE crawler.company_hiring (company_slug text, role_family text, country text, open_jobs int, PRIMARY KEY (company_slug, role_family, country));
          CREATE TABLE crawler.company_pay (company_slug text, role_family text, country text, yoe_band text, level text, currency text, pay_low int, pay_median int, pay_high int, samples int, source text, as_of date);
          ${process.env.PAY_VIEW_SQL ? readFileSync(process.env.PAY_VIEW_SQL, 'utf8') : `CREATE VIEW crawler.company_pay_shown AS SELECT * FROM (VALUES
            ('ind', 'data_ai', 'IN', 'INR', 1000000::bigint, 2000000::bigint, 3000000::bigint, 'reported', true, 12::bigint, 'Average reported by 12 people', date '2026-12-01'),
            ('ind', 'hr', 'IN', 'INR', 500000, 600000, 700000, 'estimate', true, 8, 'Estimate from 8 similar companies', date '2026-12-01'),
            ('acme', 'sales', 'US', 'USD', 90000, 95000, 99000, 'filing', true, 4, 'From 4 US visa filings', date '2026-12-01'))
            v(company_slug, role_family, country, currency, pay_low, pay_typical, pay_high, kind, is_range, samples, label, as_of);`}
          CREATE TABLE crawler.company_contact (id bigint PRIMARY KEY, company_slug text, email text, name text, title text, phone text, linkedin_url text, contact_kind text, hr_role text, country text,
            source text DEFAULT 'website', source_url text, confidence smallint DEFAULT 80, seen_at date DEFAULT '2026-12-20', outreach_status text DEFAULT 'new', hires_for text[], company_hires_for text[]);
          INSERT INTO auth.users SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid FROM generate_series(1, 9) n;
          INSERT INTO crawler.company (slug, name, domain) VALUES ('acme', 'Acme Works', 'acme.example'), ('beta', 'beta', NULL), ('euro', 'Euro Co', NULL), ('mixed', 'Mixed', NULL), ('brit', 'Brit', 'brit.co.uk'), ('quiet', 'Quiet', NULL), ('ind', 'Ind Labs', NULL);
          INSERT INTO crawler.company_hiring VALUES ('acme', 'sales', 'US', 5), ('acme', 'hr', 'US', 2), ('beta', 'software', 'US', 1), ('euro', 'sales', 'EU', 9), ('mixed', 'sales', 'US', 3), ('mixed', 'sales', 'EU', 3), ('brit', 'sales', 'US', 1), ('ind', 'data_ai', 'IN', 4);
          INSERT INTO crawler.company_pay VALUES ('ind', 'data_ai', 'IN', '', 'unknown', 'INR', 1000000, 2000000, 3000000, 12, '6figr', '2026-12-01'), ('ind', 'data_ai', 'IN', '', 'senior', 'INR', 1, 2, 3, 2, 'geeksforgeeks', '2026-12-01')${process.env.PAY_VIEW_SQL ? `, ('acme', 'sales', 'US', '', 'unknown', 'USD', 90000, 95000, 99000, 4, 'lca', '2026-12-01'), ('acme', 'hr', 'US', '', 'unknown', 'USD', 1, 2, 3, 2, 'lca', '2026-12-01');
            INSERT INTO crawler.company_pay_estimate VALUES ('ind', 'hr', 'IN', 'INR', 500000, 600000, 700000, 8, 'role', '2026-12-01')` : ''}`)
        const c = (id, slug, kind, country, x = {}) => q(`INSERT INTO crawler.company_contact (id, company_slug, contact_kind, country, email, name, title, phone, linkedin_url, source_url, hr_role, hires_for, company_hires_for)
          VALUES ($1, $2, $3, $4, $5, $6, $7, '+1 555 010 9999', $8, 'https://source.example/secret', $9, $10, $11)`,
        [id, slug, kind, country, 'email' in x ? x.email : `person${id}@${slug}.example`, x.name ?? (kind === 'personal' ? 'Jane Q Doeson' : null), x.title ?? null, x.li ?? null, x.role ?? null, x.for ?? null, x.cfor ?? null])
        await c(1, 'acme', 'shared', 'US', { for: ['sales'] }); await c(2, 'acme', 'shared', 'US'); await c(3, 'beta', 'shared', 'US', { cfor: ['software'] })
        await c(4, 'ind', 'shared', 'IN', { cfor: ['data_ai'] }); await c(5, 'euro', 'shared', 'EU', { for: ['sales'] }); await c(6, 'quiet', 'shared', null)
        await c(10, 'acme', 'personal', 'US', { role: 'talent', title: 'Nurse Recruiter', for: ['healthcare'] }); await c(11, 'ind', 'personal', 'IN', { role: 'hr_head', li: 'https://www.linkedin.com/in/jane-x/?a=1', email: null, for: ['data_ai'] })
        // held back: in the EU; unknown at EU-only, mixed, silent and British companies; unknown with a German address
        await c(20, 'euro', 'personal', 'EU', { li: 'https://linkedin.com/in/eu' }); await c(21, 'euro', 'personal', null); await c(22, 'mixed', 'personal', null); await c(23, 'quiet', 'personal', null)
        await c(24, 'brit', 'personal', null); await c(25, 'acme', 'personal', null, { email: 'x@firma.de' })
        // unknown, but the company hires in the US only
        await c(30, 'acme', 'personal', null, { role: 'campus', title: 'Call +1 (555) 010-9999', name: 'Roe, Mary' })
        await sqlTwice('80_leads.sql'); await sqlTwice('81_market_company_search.sql')
    }, { timeout: 120_000 })
    const sqlTwice = async (f) => { await pool.query(sql(f)); await pool.query(sql(f)) }
    after(async () => { await pool?.end(); await pg?.stop(); if (dir) rmSync(dir, { recursive: true, force: true }) })

    test('people in the EU and unclear countries are not listed, counted or revealed', async () => {
        const seen = await ids()
        assert.deepEqual([...seen].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 10, 11, 30])
        assert.equal((await named('lead_facets', { p_eu_personal: false })).total, 9)
        for (const id of [20, 21, 22, 23, 24, 25, 999]) assert.deepEqual(await reveal(9, id), { status: 'not_found', used: 0 }, String(id))
        assert.ok((await ids({ p_eu_personal: true })).includes(20))
        for (const id of [21, 22, 23, 24, 25]) assert.equal((await reveal(9, id, 10, true)).status, 'not_found', `the switch does not open unknown countries: ${id}`)
    })

    test('a list has no address, phone, full name, profile or source link', async () => {
        const out = await list({ p_limit: 50 })
        assert.doesNotMatch(JSON.stringify(out), /person\d|@[a-z0-9-]{2}|555|Doeson|linkedin\.com|https?:/)
        const by = Object.fromEntries(out.rows.map((r) => [r.id, r]))
        assert.deepEqual([by[10].name, by[10].email_hint, by[10].has_email, by[10].type], ['Jane D.', 'p•••@a•••.example', true, 'recruiter'])
        assert.deepEqual([by[30].name, by[30].title, by[30].country, by[30].country_basis], ['Mary R.', null, 'US', 'company'])
        assert.deepEqual([by[11].has_email, by[11].email_hint, by[11].has_linkedin], [false, null, true])
        assert.deepEqual([by[4].pay.kind, by[4].pay.is_range, by[1].pay.label], ['reported', true, 'From 4 US visa filings'])
    })

    test('order: shared first, countries take turns, unknown country last', async () => {
        assert.deepEqual(await ids(), [1, 4, 5, 3, 2, 6, 10, 11, 30])
        const pages = [...await ids({ p_limit: 4 }), ...await ids({ p_limit: 4, p_offset: 4 }), ...await ids({ p_limit: 4, p_offset: 8 })]
        assert.deepEqual(pages, await ids(), 'pages neither repeat nor lose anyone')
    })

    test('filters and their counts', async () => {
        assert.deepEqual(await ids({ p_families: ['sales'] }), [1, 5])
        assert.deepEqual(await ids({ p_company: 'acme w' }), [1, 2, 10, 30])
        assert.deepEqual(await ids({ p_company: '%' }), [])
        assert.deepEqual(await ids({ p_country: 'IN' }), [4, 11])
        assert.deepEqual(await ids({ p_type: 'hr_head' }), [11])
        assert.deepEqual(await ids({ p_open: false }), [6])
        const nurse = await list({ p_role: 'nurse', p_role_families: ['data_ai'] })
        assert.deepEqual(nurse.rows.map((r) => [r.id, r.matched]), [[4, 'field'], [10, 'title'], [11, 'field']])
        const f = await named('lead_facets', { p_country: 'IN' })
        assert.equal(f.total, 2)
        assert.deepEqual(f.country.map((x) => [x.k, x.n]), [['US', 5], ['IN', 2], ['EU', 1], [null, 1]], 'a filter does not hide its own choices')
        assert.deepEqual(f.field, [{ k: 'data_ai', n: 2 }])
        for (const key of ['country', 'type']) for (const { k, n } of f[key]) if (k) assert.equal((await list({ p_country: 'IN', [`p_${key}`]: k })).total, n, `${key} ${k}`)
    })

    test('companies: the same contacts as the list, counted per company', async () => {
        const firms = async (x = {}) => (await named('lead_companies', { p_eu_personal: false, ...x }))
        const all = await firms()
        assert.deepEqual([all.total, all.contacts], [5, (await list()).total])
        assert.deepEqual(all.rows.map((r) => [r.slug, r.open_jobs, r.contacts, r.shared]), [['euro', 9, 1, 1], ['acme', 7, 4, 2], ['ind', 4, 2, 1], ['beta', 1, 1, 1], ['quiet', 0, 1, 1]])
        assert.deepEqual(all.rows[1].hiring, [{ k: 'sales', n: 5 }, { k: 'hr', n: 2 }])
        assert.doesNotMatch(JSON.stringify(all), /@|person|Doeson|acme\.example/)
        const sales = await firms({ p_families: ['sales'], p_country: 'US' })
        assert.deepEqual(sales.rows.map(({ pay, ...r }) => r), [{ slug: 'acme', name: 'Acme Works', logo: null, contacts: 1, shared: 1, open_jobs: 5, hiring: [{ k: 'sales', n: 5 }] }])
        assert.deepEqual((await firms({ p_sort: 'name' })).rows.map((r) => r.slug), ['acme', 'beta', 'euro', 'ind', 'quiet'])
        assert.deepEqual((await firms({ p_sort: 'contacts', p_limit: 1, p_offset: 1 })).rows.map((r) => r.slug), ['ind'])
        assert.deepEqual([await ids({ p_company: '=ind' }), await ids({ p_company: '=in' }), await ids({ p_company: 'in' })], [[4, 11], [], [4, 11]])
        const pay = (r) => r.pay.map((x) => [x.field, x.low, x.typical, x.high, x.kind, x.label])
        assert.deepEqual(pay(sales.rows[0]), [['sales', 90000, 95000, 99000, 'filing', 'From 4 US visa filings']])
        assert.deepEqual(pay(all.rows[2]).at(-1), ['hr', 500000, 600000, 700000, 'estimate', 'Estimate from 8 similar companies'])
        assert.deepEqual([all.rows[3].pay, (await firms({ p_country: 'US' })).rows.find((r) => r.slug === 'ind')], [[], undefined])
        const basis = Object.fromEntries((await list({ p_limit: 50 })).rows.map((r) => [r.id, r.fields_basis]))
        assert.deepEqual([basis[1], basis[2], basis[3]], ['contact', null, 'company'])
    })

    test('many reveals at once cannot pass the limit; opening again is free', async () => {
        const all = await ids()
        const out = await Promise.all([...all, ...all, ...all].map((id) => reveal(2, id, 4)))
        const opened = new Set(out.filter((r) => r.status === 'ok').map((r) => Number(r.contact.id)))
        assert.equal(opened.size, 4)
        assert.equal(await one('SELECT count(*)::int FROM public.lead_reveals WHERE user_id = $1', [U(2)]), 4)
        const [a] = opened; const other = all.find((i) => !opened.has(i))
        assert.deepEqual([(await reveal(2, a, 4)).status, (await reveal(2, other, 4)).status, (await reveal(3, other, 4)).status], ['ok', 'limit', 'ok'])
        await q("UPDATE public.lead_reveals SET revealed_at = now() - interval '1 day' WHERE user_id = $1", [U(2)])
        assert.equal((await reveal(2, other, 4)).status, 'ok', 'a new day')
        assert.equal((await reveal(4, a, 0)).status, 'limit')
        assert.deepEqual((await list({ p_user: U(3), p_limit: 50 })).rows.filter((r) => r.revealed).map((r) => Number(r.id)), [other])
        const mail = await reveal(5, 10)
        assert.deepEqual([mail.contact.email, 'phone' in mail.contact], ['person10@acme.example', false])
        assert.doesNotMatch(JSON.stringify(await reveal(5, 30)), /555/)
    })

    test('a removal hides the contact everywhere, also after a reload under a new id, and for people who opened it before', async () => {
        assert.equal((await reveal(6, 1)).status, 'ok')
        await q("SELECT public.lead_suppress('email', ' Person1@ACME.example ', 'asked')")
        assert.equal((await reveal(6, 1)).status, 'not_found')
        await q("SELECT public.lead_suppress('linkedin', 'linkedin.com/in/Jane-X')")
        await q("SELECT public.lead_suppress('contact', '3')")
        await q('UPDATE crawler.company_contact SET id = 103 WHERE id = 3')
        assert.deepEqual(await ids(), [4, 5, 2, 6, 10, 30].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)))
        await q("SELECT public.lead_suppress('domain', 'https://www.acme.example/contact')")
        await q("SELECT public.lead_suppress('company', 'quiet')")
        await q("UPDATE crawler.company_contact SET outreach_status = 'do_not_contact' WHERE id = 5")
        assert.deepEqual(await ids(), [4])
        assert.equal((await named('lead_facets', {})).total, 1)
        assert.doesNotMatch(JSON.stringify(await q('SELECT * FROM public.lead_suppressions')), /person1|jane/i)
        await assert.rejects(q("SELECT public.lead_suppress('phone', 'x')"))
    })
    const ORDER = [2, 4, 5, 6, 10, 30]

    test('only the server role may use any of it', async () => {
        const rows = await q(`SELECT p.proname, r.rolname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace, pg_roles r
          WHERE n.nspname = 'public' AND (p.proname LIKE 'lead\\_%' OR p.proname = 'market_company_search') AND r.rolname IN ('anon', 'authenticated', 'aa_worker_x', 'service_role') AND has_function_privilege(r.oid, p.oid, 'EXECUTE')`)
        assert.ok(rows.length === 11 && rows.every((r) => r.rolname === 'service_role'), JSON.stringify(rows))
        for (const t of ['lead_reveals', 'lead_suppressions']) for (const r of ['anon', 'authenticated', 'aa_worker_x']) assert.equal(await one('SELECT has_table_privilege($1, $2, $3)', [r, `public.${t}`, 'SELECT']), false)
    })

    test('companies by name for the market search', async () => {
        const of = async (t, c = 'US') => (await q('SELECT * FROM public.market_company_search($1, $2)', [t, c])).map((r) => [r.slug, Number(r.open)])
        assert.deepEqual([await of('acme'), await of('ACME-W'), await of('labs', 'IN'), await of('acme', 'IN'), await of('%'), await of('')], [[['acme', 7]], [], [['ind', 4]], [], [], []])
    })
})
