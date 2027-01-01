// Made-up jobs in the format of the crawler's search file (schema 1). Used by the tests and scripts/jobs-load.mjs.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { FIELD_GROUP, GROUPS } from '../../lib/jobsQuery.js'

const DDL = `
CREATE TABLE jobs(id INTEGER PRIMARY KEY, key TEXT NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL, company TEXT, company_slug TEXT, location TEXT, locations TEXT, city TEXT,
  country TEXT NOT NULL, source TEXT, pay TEXT, years REAL, skills TEXT, posted INTEGER, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, also_n INTEGER NOT NULL DEFAULT 0);
CREATE TABLE facet(id INTEGER PRIMARY KEY, country INTEGER NOT NULL, region INTEGER NOT NULL, field INTEGER NOT NULL, role INTEGER NOT NULL, mode INTEGER NOT NULL, type INTEGER NOT NULL,
  level INTEGER NOT NULL, city INTEGER NOT NULL, company INTEGER NOT NULL, posted INTEGER NOT NULL, has_pay INTEGER NOT NULL, source INTEGER NOT NULL);
CREATE VIRTUAL TABLE fts USING fts5(title, company, location, skills, content='', tokenize='unicode61 remove_diacritics 2', prefix='2 3');
CREATE TABLE suggest(norm TEXT NOT NULL, kind TEXT NOT NULL, id INTEGER NOT NULL, main INTEGER NOT NULL, label TEXT NOT NULL, slug TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(norm, kind, id)) WITHOUT ROWID;
CREATE TABLE alias(key TEXT PRIMARY KEY, id INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID;`
const INDEXES = `
CREATE UNIQUE INDEX jobs_key ON jobs(key);
CREATE INDEX suggest_slug ON suggest(kind, slug) WHERE main = 1;
CREATE INDEX suggest_id ON suggest(kind, id) WHERE main = 1;
INSERT INTO fts(fts) VALUES('optimize'); ANALYZE;`

const COUNTRY = [[0, 'EU', 'Europe', 3], [840, 'US', 'United States', 1], [356, 'IN', 'India', 2], [276, 'DE', 'Germany', 3], [826, 'GB', 'United Kingdom', 3]].map(([id, slug, label, region]) => ({ id, slug, label, region }))
const list = (...slugs) => slugs.map((slug, i) => ({ id: i + 1, slug, label: slug[0].toUpperCase() + slug.slice(1).replace('_', ' ') }))
const MODE = list('remote', 'hybrid', 'onsite')
const TYPE = list('full_time', 'part_time', 'contract', 'internship')
const LEVEL = list('entry', 'mid', 'senior', 'lead', 'manager', 'director')
const SOURCE = list('greenhouse', 'workday', 'linkedin', 'icims', 'rss', 'successfactors', 'tcs', 'infosys', 'cognizant')
const GROUP = Object.entries(GROUPS).map(([slug, label], i) => ({ id: i + 1, slug, label }))
export const slugify = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
export const keyOf = (url) => createHash('sha256').update(url).digest('hex').slice(0, 16)
const catalog = JSON.parse(readFileSync(new URL('../../config/roleCatalog.json', import.meta.url), 'utf8'))

/** jobs: [{ title, company, city, country, field?, role?, mode?, level?, type?, source?, pay?, skills?, posted (unix) | null, url?, dup?, group? }], newest first. groups: false = a file from before the job_group column, before: true = one with posted_before */
export function writeJobsFile(file, jobs, { version = '20261230T1709Z', schema = '1', rows, groups = true, before = false } = {}) {
    const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)Z$/.exec(version)
    const builtAt = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00Z`
    const now = Date.parse(builtAt) / 1000
    const FIELD = catalog.fields.map((f, i) => ({ id: i + 1, slug: f.id, label: f.label, tech: !!f.tech }))
    const roles = new Map()
    catalog.fields.forEach((f, i) => f.roles.forEach((r) => { if (!roles.has(slugify(r))) roles.set(slugify(r), { id: roles.size + 1, slug: slugify(r), label: r, field: i + 1 }) }))
    const id = (enums, slug) => (slug ? enums.find((e) => e.slug === slug)?.id ?? 0 : 0)
    const db = new Database(file)
    db.pragma('journal_mode = OFF')
    db.pragma('synchronous = OFF')
    db.exec(groups ? DDL.replace('source INTEGER NOT NULL)', 'source INTEGER NOT NULL, job_group INTEGER NOT NULL)') : DDL)
    if (before) db.exec('ALTER TABLE jobs ADD COLUMN posted_before INTEGER')
    const J = db.prepare(`INSERT INTO jobs VALUES(${'?,'.repeat(before ? 18 : 17)}?)`)
    const F = db.prepare(`INSERT INTO facet VALUES(${'?,'.repeat(groups ? 13 : 12)}?)`)
    const T = db.prepare('INSERT INTO fts(rowid, title, company, location, skills) VALUES(?,?,?,?,?)')
    const names = { city: new Map(), company: new Map(), role: new Map(), field: new Map(), country: new Map() }
    const count = (kind, slug, label, nid) => {
        const e = names[kind].get(slug) || { id: nid ?? names[kind].size + 1, slug, label, n: 0 }
        e.n++
        names[kind].set(slug, e)
        return e.id
    }
    db.transaction(() => {
        jobs.forEach((j, i) => {
            const n = i + 1
            const url = j.url || `https://boards.example-ats.com/${slugify(j.company)}/jobs/${7_000_000_000 + n}`
            const c = COUNTRY.find((x) => x.slug === j.country)
            const role = j.role ? roles.get(j.role) : null
            const field = role ? role.field : id(FIELD, j.field)
            const location = j.city ? `${j.city}, ${c.label}` : null
            const seen = now - 3600
            J.run(n, keyOf(url), url, j.title, j.company, slugify(j.company), location, null, j.city || null, j.country, j.source || 'greenhouse', j.pay ? JSON.stringify(j.pay) : null, null, j.skills || null, j.posted ?? null, j.first_seen ?? seen, now, j.dup ? 1 : 0, ...(before ? [j.posted_before ?? null] : []))
            if (j.dup) db.prepare('INSERT INTO alias VALUES(?,?)').run(keyOf(j.dup), n)
            F.run(n, c.id, c.region, field, role?.id ?? 0, id(MODE, j.mode), id(TYPE, j.type), id(LEVEL, j.level), j.city ? count('city', slugify(`${j.city} ${j.country}`), j.city) : 0, count('company', slugify(j.company), j.company), j.posted ?? j.first_seen ?? seen, j.pay ? 1 : 0, id(SOURCE, j.source || 'greenhouse'), ...(groups ? [id(GROUP, j.group || FIELD_GROUP[FIELD[field - 1]?.slug])] : []))
            if (role) count('role', role.slug, role.label, role.id)
            if (field) count('field', FIELD[field - 1].slug, FIELD[field - 1].label, field)
            count('country', c.slug, c.label, c.id)
            T.run(n, j.title, j.company, location, j.skills || null)
        })
        const S = db.prepare('INSERT OR IGNORE INTO suggest VALUES(?,?,?,?,?,?,?)')
        for (const [kind, map] of Object.entries(names)) for (const e of map.values()) {
            const words = e.label.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(' ')
            words.forEach((_, i) => S.run(words.slice(i).join(' '), kind, e.id, i ? 0 : 1, e.label, e.slug, e.n))
        }
        const M = db.prepare('INSERT INTO meta VALUES(?,?)')
        const enums = { country: COUNTRY, region: list('US', 'IN', 'EU'), mode: MODE, type: TYPE, level: LEVEL, field: FIELD, role: [...roles.values()], source: SOURCE, ...(groups ? { job_group: GROUP } : {}) }
        for (const [k, v] of Object.entries({ schema, version, built_at: builtAt, rows: String(rows ?? jobs.length), enums: JSON.stringify(enums) })) M.run(k, v)
    })()
    db.exec(INDEXES)
    db.close()
    return file
}

/** Many made-up jobs with the shares of the live numbers of 30 Dec 2026. The same seed gives the same jobs. */
export function manyJobs(n, { seed = 7, end = Date.parse('2026-12-30T17:09:00Z') / 1000 } = {}) {
    let s = seed
    const rnd = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
    const pick = (a) => a[Math.floor(rnd() * a.length)]
    const skew = (a) => a[Math.floor(rnd() ** 2.5 * a.length)] // the first ones are common
    const roles = catalog.fields.flatMap((f) => f.roles.map((r) => ({ label: r, slug: slugify(r), field: f.id }))).sort(() => rnd() - 0.5)
    const words = 'North Blue Summit Apex Vertex Green Prime Global Urban Silver Delta Nova Atlas Harbor Pioneer Cedar Quantum Bright River Stone'.split(' ')
    const kinds = 'Health Bank Foods Logistics Systems Energy Retail Pharma Hotels Motors Software Insurance Media Labs Schools Partners Airlines Telecom Steel Care'.split(' ')
    const ends = ['', ' Group', ' Inc', ' Holdings', ' International', ' Technologies', ' Services', ' Europe', ' India', ' America', ' Solutions', ' Works', ' Digital', ' Network']
    const companies = words.flatMap((a) => kinds.flatMap((b) => ends.map((c) => `${a} ${b}${c}`))).sort(() => rnd() - 0.5)
    const places = {
        US: 'New York|Chicago|Houston|Dallas|Atlanta|San Francisco|Seattle|Boston|Denver|Phoenix|Miami|Austin|Columbus|Nashville|Tampa'.split('|'),
        IN: 'Bengaluru|Mumbai|Pune|Hyderabad|Chennai|Gurugram|Noida|Kolkata|Ahmedabad'.split('|'), DE: ['Berlin', 'Munich', 'Hamburg'], GB: ['London', 'Leeds', 'Manchester'], EU: ['Paris', 'Milan', 'Madrid', 'Warsaw'],
    }
    const skills = 'Python|SQL|Java|React|AWS|Excel|SAP|Salesforce|Kubernetes|Figma|C++|Docker|Tableau|Go'.split('|')
    const some = (p, a) => (rnd() < p ? pick(a) : undefined)
    return Array.from({ length: n }, (_, i) => {
        const r = skew(roles)
        const x = rnd()
        const country = x < 0.76 ? 'US' : x < 0.84 ? 'IN' : pick(['DE', 'GB', 'EU'])
        const known = rnd()
        const low = 30_000 + Math.floor(rnd() * 170) * 1000
        return {
            title: `${pick(['', '', '', 'Senior ', 'Junior ', 'Lead '])}${r.label}${pick(['', '', ' II', ' - Night Shift', ', Remote', ' (m/f/d)', ' - Payments'])}`,
            company: skew(companies), city: rnd() < 0.9 ? pick(places[country]) : null, country,
            role: known < 0.33 ? r.slug : undefined, field: known < 0.7 ? r.field : undefined,
            mode: some(0.3, ['remote', 'hybrid', 'onsite']), type: some(0.5, ['full_time', 'full_time', 'part_time', 'contract', 'internship']), level: some(0.3, ['entry', 'mid', 'senior', 'lead', 'manager']),
            source: pick(['greenhouse', 'workday', 'linkedin', 'icims']), pay: rnd() < 0.057 ? [low, Math.round(low * 1.3), 'USD'] : null,
            skills: rnd() < 0.3 ? [...new Set([pick(skills), pick(skills), pick(skills)])].join(', ') : null, posted: i % 9 === 4 ? null : end - Math.floor((i * 15 * 86400) / n), first_seen: end - Math.floor((i * 15 * 86400) / n),
        }
    })
}
