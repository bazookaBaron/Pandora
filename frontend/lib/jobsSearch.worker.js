/**
 * Reads one jobs search file (format: search_index.py in the JobCrawler repo). Runs in a worker thread, because SQLite calls block.
 *
 * The filter columns (13 small numbers per job, about 4 MB) are held in memory as typed arrays. The text index only says which
 * jobs match the words; every combination of filters, the exact total and the filter counts are then one pass over those arrays.
 * Job ids run newest first, so "newest" needs no sorting. better-sqlite3 is loaded here only: without it the site still starts.
 *
 * Messages: { id, op, args } -> { id, value } or { id, error }. First message: { ready: info } or { failed: reason }.
 */
import { parentPort, workerData } from 'node:worker_threads'
import { ownSite } from './companySite.js'
import { FACETS, FIELD_GROUP, GROUPS, MULTI, NOT_STATED, OFFICE_GROUPS, PAGE_SIZE, POSTED, correct, matchQuery, wordsOf } from './jobsQuery.js'

const FORMAT = '1'
const RANK_NEWEST = 5000 // best match looks at the newest matches only
const KEEP_IDS = 3000 // of one result list: 20 pages and room for the company rule
const KEEP_LISTS = 60
const PER_COMPANY = 3
const PER_LIST = 60 // jobs of one company kept in a list before those of all others: 3 on each of 20 pages
const PER_RANK = 500 // of one company among the newest matches that best match looks at
const FEW = 5
const TOP = { role: 30, city: 30, company: 30 }
const LISTED = 30
const EUROPE = 3
const COLUMNS = { country: Int16Array, region: Uint8Array, field: Uint8Array, role: Uint16Array, mode: Uint8Array, type: Uint8Array, level: Uint8Array, city: Int32Array, company: Int32Array, posted: Float64Array, has_pay: Uint8Array, source: Uint16Array }

// SuccessFactors jobs that the crawler labels 'rss', like other feeds. Same check as SF_URL_RE in the applier (saas/discovery/job_index.py): its
// own hosts, or a career site on the company's domain: /job/<City-Title-560001>/<number>/. Other feeds have no such addresses.
const SF_URL = /^https?:\/\/[^/?#]*\b(successfactors|sapsf|jobs2web)\.(com|eu|cn)([:/?#]|$)|^https?:\/\/[^/?#]+\/(?:[^/?#]+\/){0,2}job\/[^/?#]+\/\d{6,}\/?([?#]|$)/i

const plain = (s) => String(s).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim()
const iso = (t) => (t ? new Date(t * 1000).toISOString().replace('.000Z', 'Z') : null)
const json = (v) => { try { return v ? JSON.parse(v) : null } catch { return null } }
const httpUrl = (u) => (/^https?:\/\/[^\s]+$/i.test(u || '') ? u : null)

export function createEngine(db, { autoApply = [], check = false } = {}) {
    db.pragma('query_only = 1')
    db.pragma('cache_size = -16384')
    const meta = Object.fromEntries(db.prepare('SELECT key, value FROM meta').raw().all())
    if (meta.schema !== FORMAT) throw new Error(`search file format ${meta.schema} is not supported`)
    if (check && db.pragma('quick_check(1)', { simple: true }) !== 'ok') throw new Error('the search file is damaged')
    const rows = db.prepare('SELECT count(*) FROM jobs').pluck().get()
    const top = db.prepare('SELECT max(id) FROM facet').pluck().get() || 0
    if (!rows || Number(meta.rows) !== rows || db.prepare('SELECT count(*) FROM facet').pluck().get() !== rows) throw new Error('the search file is incomplete')
    if (top > rows * 2) throw new Error('job ids are not numbered 1, 2, 3')

    // ── columns ──
    const names = Object.keys(COLUMNS)
    const col = Object.fromEntries(names.map((n) => [n, new COLUMNS[n](top + 1)]))
    const lists = names.map((n) => col[n])
    const present = new Uint8Array(top + 1)
    for (const r of db.prepare(`SELECT id, ${names.join(', ')} FROM facet`).raw().iterate()) {
        present[r[0]] = 1
        for (let i = 0; i < lists.length; i++) lists[i][r[0]] = r[i + 1]
    }
    const builtAt = Math.floor(Date.parse(meta.built_at) / 1000)
    if (!builtAt) throw new Error('the search file has no build time')

    // ── names of the numbers ──
    const enums = json(meta.enums) || {}
    const byId = {}
    const bySlug = {}
    for (const k of ['country', 'field', 'role', 'mode', 'type', 'level', 'source']) {
        byId[k] = new Map((enums[k] || []).map((e) => [e.id, e]))
        bySlug[k] = new Map((enums[k] || []).map((e) => [e.slug, e.id]))
    }
    const named = db.prepare('SELECT label, slug FROM suggest WHERE kind = ? AND id = ? AND main = 1 LIMIT 1')
    const numbered = db.prepare('SELECT id FROM suggest WHERE kind = ? AND slug = ? AND main = 1 LIMIT 1').pluck()
    const autoSource = new Uint8Array(65536)
    // kind of work: the file says it, or it follows from the field (files made before the column)
    if (!enums.job_group) enums.job_group = Object.entries(GROUPS).map(([slug, label], i) => ({ id: i + 1, slug, label }))
    byId.group = new Map(enums.job_group.map((e) => [e.id, e]))
    bySlug.group = new Map(enums.job_group.map((e) => [e.slug, e.id]))
    col.group = new Uint8Array(top + 1)
    if (db.pragma('table_info(facet)').some((c) => c.name === 'job_group')) for (const [id, g] of db.prepare('SELECT id, job_group FROM facet').raw().iterate()) col.group[id] = g
    else for (let i = 1; i <= top; i++) col.group[i] = bySlug.group.get(FIELD_GROUP[byId.field.get(col.field[i])?.slug]) || 0
    const inOffice = new Uint8Array(256)
    for (const g of OFFICE_GROUPS) if (bySlug.group.has(g)) inOffice[bySlug.group.get(g)] = 1
    // jobs without a posting date: kept in order by the day we first saw them, but never counted as posted in the last days
    const undated = new Uint8Array(top + 1)
    for (const id of db.prepare('SELECT id FROM jobs WHERE posted IS NULL').pluck().iterate()) undated[id] = 1
    for (const s of autoApply) if (bySlug.source.has(s)) autoSource[bySlug.source.get(s)] = 1
    const canApply = Uint8Array.from(col.source, (s) => autoSource[s])
    if (autoApply.includes('successfactors') && bySlug.source.has('rss')) {
        for (const [id, url] of db.prepare('SELECT j.id, j.url FROM jobs j JOIN facet f ON f.id = j.id WHERE f.source = ?').raw().iterate(bySlug.source.get('rss'))) if (SF_URL.test(url || '')) canApply[id] = 1
    }

    // ── filters: one yes/no table per filter, checked row by row ──
    const sizes = {}
    const quick = (name, ids) => {
        const size = (sizes[name] ||= col[name].reduce((a, b) => Math.max(a, b), 0) + 1)
        const yes = new Uint8Array(size)
        for (const id of ids) if (id >= 0 && id < size) yes[id] = 1
        const c = col[name]
        return (i) => yes[c[i]] === 1
    }
    function tests(f) {
        const out = []
        for (const name of MULTI) {
            const want = f[name]
            if (!want) continue
            const ids = []
            for (const slug of want) {
                if (slug === NOT_STATED) ids.push(0)
                else {
                    const id = byId[name] ? bySlug[name].get(slug) : numbered.get(name, slug)
                    if (id) ids.push(id)
                }
            }
            let fits = quick(name, name === 'country' ? ids.filter(Boolean) : ids)
            if (name === 'country' && want.includes('EU')) { // all of Europe, also where the exact country is not known
                const exact = fits
                fits = (i) => col.region[i] === EUROPE || exact(i)
            }
            out.push({ name, fits })
        }
        if (f.posted) { const from = builtAt - POSTED[f.posted]; out.push({ name: 'posted', fits: (i) => col.posted[i] >= from && !undated[i] }) }
        if (f.pay) out.push({ name: 'pay', fits: (i) => col.has_pay[i] === 1 })
        if (f.auto_apply) out.push({ name: 'auto_apply', fits: (i) => canApply[i] === 1 })
        return out
    }

    // ── lists ──
    const matching = db.prepare('SELECT rowid FROM fts WHERE fts MATCH ? ORDER BY rowid').pluck()
    const scored = db.prepare('SELECT rowid, bm25(fts, 10.0, 3.0, 2.0, 4.0) FROM fts WHERE fts MATCH ? AND rowid <= ?').raw()

    function pass(q, list) {
        const hits = []
        const ok = (i) => { for (const t of list) if (!t.fits(i)) return false; return true }
        if (q) { for (const i of matching.all(q)) if (ok(i)) hits.push(i) } else for (let i = 1; i <= top; i++) if (present[i] && ok(i)) hits.push(i)
        return hits
    }
    /** The first `max` jobs in the same order, at most `most` per company (not known = no limit). Only when that is too few, the skipped ones follow. */
    function mixed(hits, most, max) {
        if (hits.length <= most) return hits.slice(0, max)
        const n = new Map()
        const out = []
        const skipped = []
        for (const i of hits) {
            if (out.length >= max) break
            const c = col.company[i]
            const k = n.get(c) || 0
            if (c && k >= most) { if (skipped.length < max) skipped.push(i) } else { n.set(c, k + 1); out.push(i) }
        }
        for (let k = 0; out.length < max && k < skipped.length; k++) out.push(skipped[k])
        return out
    }
    function rank(q, hits) {
        const newest = mixed(hits, PER_RANK, RANK_NEWEST)
        const wanted = new Set(newest)
        const points = new Map()
        for (const [id, s] of scored.iterate(q, newest.reduce((a, b) => Math.max(a, b), 0))) {
            // bm25 is negative, lower = better; a job of today gets up to a quarter more than one of last week
            if (wanted.has(id)) points.set(id, s * (1 + 0.25 * Math.exp(-Math.max(0, builtAt - col.posted[id]) / 259_200)))
        }
        return newest.sort((a, b) => points.get(a) - points.get(b) || a - b)
    }

    /** Newest first inside each: the wanted field, then office jobs, then the others. */
    function officeFirst(hits, first) {
        const want = first ? bySlug.field.get(first) : 0
        const parts = [[], [], []]
        for (const i of hits) parts[want && col.field[i] === want ? 0 : inOffice[col.group[i]] ? 1 : 2].push(i)
        return parts.flat()
    }

    const kept = new Map()
    function found(f, sort, first) {
        const key = JSON.stringify([f, sort, first])
        const old = kept.get(key)
        if (old) { kept.delete(key); kept.set(key, old); return old }
        const q = f.q ? matchQuery(f.q) : null
        const hits = pass(q, tests(f))
        const order = sort === 'office' ? officeFirst(hits, first) : q && sort === 'best' && hits.length > 1 ? rank(q, hits) : hits
        const ids = Int32Array.from(f.company ? order.slice(0, KEEP_IDS) : mixed(order, PER_LIST, KEEP_IDS))
        const out = { total: hits.length, ids }
        kept.set(key, out)
        if (kept.size > KEEP_LISTS) kept.delete(kept.keys().next().value)
        return out
    }

    /** Pages of a list with at most 3 jobs per company each; the rest move to the next page. The same list always gives the same pages. */
    function pageOf(ids, page, spread) {
        if (!spread) return { ids: [...ids.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)], more: ids.length > page * PAGE_SIZE }
        let waiting = []
        let at = 0
        let out = []
        for (let p = 1; p <= page; p++) {
            out = []
            const seen = new Map()
            const take = (id) => {
                const c = col.company[id]
                const n = seen.get(c) || 0
                if (c && n >= PER_COMPANY) return false
                seen.set(c, n + 1)
                out.push(id)
                return true
            }
            const later = []
            for (const id of waiting) if (out.length >= PAGE_SIZE || !take(id)) later.push(id)
            for (; out.length < PAGE_SIZE && at < ids.length; at++) if (!take(ids[at])) later.push(ids[at])
            while (out.length < PAGE_SIZE && later.length) out.push(later.shift()) // only a few companies are left
            waiting = later
        }
        return { ids: out, more: waiting.length > 0 || at < ids.length }
    }

    // a job without a date that was already open on this day (files from January 2027 on)
    const before = db.pragma('table_info(jobs)').some((c) => c.name === 'posted_before') ? 'posted_before' : 'NULL AS posted_before'
    const cardRow = db.prepare(`SELECT id, key, url, title, company, company_slug, location, country, source, pay, skills, posted, first_seen, also_n, ${before} FROM jobs WHERE id = ?`)
    const fullRow = db.prepare('SELECT * FROM jobs WHERE id = ?')
    const slugOf = (kind, id) => (id ? byId[kind].get(id)?.slug ?? null : null)
    const choice = (kind, id) => { const e = id ? byId[kind].get(id) : null; return e ? { value: e.slug, label: e.label } : null }
    const cityOf = (id) => { const e = id ? named.get('city', id) : null; return e ? { value: e.slug, label: e.label } : null }

    function card(r, skills = 4) {
        const i = r.id
        const pay = json(r.pay)
        return {
            key: r.key, title: r.title, company: r.company, company_value: col.company[i] ? named.get('company', col.company[i])?.slug ?? null : null, company_slug: r.company_slug,
            location: r.location, country: r.country, city: cityOf(col.city[i]),
            group: slugOf('group', col.group[i]), field: choice('field', col.field[i]), role: choice('role', col.role[i]),
            mode: slugOf('mode', col.mode[i]), level: slugOf('level', col.level[i]), type: slugOf('type', col.type[i]),
            pay: Array.isArray(pay) ? { min: pay[0] ?? null, max: pay[1] ?? null, currency: pay[2] ?? null, per: 'year' } : null,
            skills: r.skills ? r.skills.split(', ').slice(0, skills) : [],
            posted_at: iso(r.posted || r.first_seen), date_is_exact: !!r.posted, posted_before: r.posted ? null : iso(r.posted_before),
            source: r.source, auto_apply: canApply[i] === 1, similar: r.also_n,
            own_site: ownSite(r.url, { company: r.company, slug: r.company_slug }), // for the icon; lib/companyIcons.js takes it out again
        }
    }
    const cards = (ids) => ids.map((id) => card(cardRow.get(id)))

    let words = null
    function knownWords() {
        if (words) return words
        words = new Map()
        for (const [label, n] of db.prepare("SELECT label, n FROM suggest WHERE main = 1 AND (kind IN ('role', 'field', 'city') OR (kind = 'company' AND n >= 5))").raw().iterate()) {
            for (const w of plain(label).split(/[^\p{L}\p{N}]+/u)) if (w.length >= 3) words.set(w, (words.get(w) || 0) + n)
        }
        return words
    }

    const ops = {
        search({ page = 1, sort = 'newest', first, ...f }) {
            const { total, ids } = found(f, sort, first)
            const part = pageOf(ids, page, !f.company)
            const out = { version: meta.version, updated_at: meta.built_at, total, did_you_mean: null, jobs: cards(part.ids), close_matches: [], more: part.more }
            if (f.q && page === 1 && total < FEW) {
                const better = correct(f.q, knownWords())
                if (better && found({ ...f, q: better }, 'newest').total > total) out.did_you_mean = better
                if (wordsOf(f.q).length > 1) {
                    const any = matchQuery(f.q, { any: true })
                    const have = new Set(ids)
                    const near = pass(any, tests(f)).filter((i) => !have.has(i))
                    if (near.length) out.close_matches = cards(pageOf(rank(any, near), 1, !f.company).ids.slice(0, 10))
                }
            }
            return out
        },

        /** Counts of every filter; each one ignores its own choice, so more of the same kind can be added. only + find: search inside one long list. */
        facets({ only = null, find = null, ...f }) {
            const list = tests(f)
            const names = only ? [only] : FACETS
            const tally = {}
            for (const n of names) if (MULTI.includes(n)) tally[n] = new Uint32Array((sizes[n] ||= col[n].reduce((a, b) => Math.max(a, b), 0) + 1))
            const more = { europe: 0, pay: 0, auto_apply: 0, posted: Object.fromEntries(Object.keys(POSTED).map((k) => [k, 0])), any: 0 }
            const since = Object.entries(POSTED).map(([k, s]) => [k, builtAt - s])
            let total = 0
            const add = (n, i) => {
                if (n === 'posted') { more.any++; if (!undated[i]) for (const [k, from] of since) if (col.posted[i] >= from) more.posted[k]++ } else if (n === 'pay') more.pay += col.has_pay[i]
                else if (n === 'auto_apply') more.auto_apply += canApply[i]
                else { tally[n][col[n][i]]++; if (n === 'country' && col.region[i] === EUROPE) more.europe++ }
            }
            const visit = (i) => {
                let miss = null
                for (const t of list) if (!t.fits(i)) { if (miss) return; miss = t.name }
                if (miss) { if (!only || only === miss) add(miss, i); return }
                total++
                for (const n of names) add(n, i)
            }
            const q = f.q ? matchQuery(f.q) : null
            if (q) for (const i of matching.all(q)) visit(i)
            else for (let i = 1; i <= top; i++) if (present[i]) visit(i)

            const facets = {}
            for (const n of names) {
                if (n === 'posted') facets[n] = [['any', 'Any time', more.any], ['24h', 'Last 24 hours', more.posted['24h']], ['3d', 'Last 3 days', more.posted['3d']], ['7d', 'Last 7 days', more.posted['7d']]].map(([value, label, count]) => ({ value, label, count }))
                else if (n === 'pay') facets[n] = [{ value: '1', label: 'Pay stated', count: more.pay }]
                else if (n === 'auto_apply') facets[n] = [{ value: '1', label: 'Can auto apply', count: more.auto_apply }]
                else facets[n] = choices(n, tally[n], new Set(f[n] || []), find, more)
            }
            return { version: meta.version, updated_at: meta.built_at, total, facets }
        },

        suggest({ q }) {
            const t = plain(q)
            if (t.length < 2) return { suggestions: [] }
            const best = new Map()
            for (const r of db.prepare('SELECT kind, id, main, label, slug, n FROM suggest WHERE norm >= ? AND norm < ? || char(1114111)').iterate(t, t)) {
                const k = `${r.kind}:${r.id}`
                if (!best.has(k) || r.main) best.set(k, r)
            }
            const order = [...best.values()].sort((a, b) => b.n * (b.main ? 3 : 1) - a.n * (a.main ? 3 : 1) || (a.label < b.label ? -1 : 1))
            const per = {}
            const out = []
            for (const r of order) {
                if (out.length >= 8) break
                if ((per[r.kind] = (per[r.kind] || 0) + 1) <= 4) out.push({ kind: r.kind, value: r.slug, label: r.label, count: r.n })
            }
            return { suggestions: out }
        },

        job({ key }) {
            const id = db.prepare('SELECT id FROM jobs WHERE key = ?').pluck().get(key) ?? db.prepare('SELECT id FROM alias WHERE key = ?').pluck().get(key)
            const r = id ? fullRow.get(id) : null
            if (!r) return null
            return { ...card(r, 30), url: httpUrl(r.url), locations: json(r.locations) || (r.location ? [r.location] : []), years: r.years, first_seen: iso(r.first_seen), last_seen: iso(r.last_seen) }
        },

        /** Up to 200 jobs by key, in the same order; null = no longer in the file. */
        jobs({ keys }) {
            return keys.slice(0, 200).map((key) => ops.job({ key }))
        },

        /** Which of these keys are still open (also as a hidden duplicate). */
        open({ keys }) {
            const has = db.prepare('SELECT 1 FROM jobs WHERE key = @k UNION ALL SELECT 1 FROM alias WHERE key = @k LIMIT 1').pluck()
            return keys.filter((k) => has.get({ k }))
        },
    }

    function choices(name, tally, chosen, find, more) {
        const needle = find ? plain(find) : null
        const fixed = byId[name] // null for city and company: their names are read from the file only for the ones shown
        const out = []
        const entry = (id, count) => {
            const e = fixed ? fixed.get(id) : named.get(name, id)
            return e ? { value: e.slug, label: e.label, count } : null
        }
        const none = tally[0] || 0
        if (needle && !fixed) {
            for (const r of db.prepare('SELECT id, label, slug FROM suggest WHERE kind = ? AND main = 1').iterate(name)) if (tally[r.id] && plain(r.label).includes(needle)) out.push({ value: r.slug, label: r.label, count: tally[r.id] })
        } else {
            let ids = []
            for (let id = 1; id < tally.length; id++) if (tally[id]) ids.push(id)
            ids.sort((a, b) => tally[b] - tally[a])
            if (!needle && TOP[name]) ids = ids.slice(0, TOP[name])
            for (const id of ids) { const e = entry(id, tally[id]); if (e && (!needle || plain(e.label).includes(needle))) out.push(e) }
        }
        if (name === 'country' && more.europe && (!needle || 'europe'.includes(needle))) out.push({ value: 'EU', label: 'Europe', count: more.europe, group: true })
        out.sort((a, b) => b.count - a.count)
        if (needle) return out.slice(0, LISTED)
        for (const slug of chosen) { // a chosen value stays visible, also at 0
            if (slug === NOT_STATED || out.some((e) => e.value === slug)) continue
            const id = fixed ? bySlug[name].get(slug) : numbered.get(name, slug)
            const e = id ? entry(id, tally[id] || 0) : null
            if (e) out.push(e)
        }
        if (name !== 'country' && (none || chosen.has(NOT_STATED))) out.push({ value: NOT_STATED, label: 'Not stated', count: none })
        return out
    }

    const byCountry = {}
    for (let i = 1; i <= top; i++) {
        if (!present[i]) continue
        const c = col.region[i] === EUROPE ? 'EU' : slugOf('country', col.country[i]) || 'other'
        byCountry[c] = (byCountry[c] || 0) + 1
    }
    return { info: { rows, version: meta.version, updatedAt: meta.built_at, byCountry }, run: (op, args) => { if (!Object.hasOwn(ops, op)) throw new Error('unknown request'); return ops[op](args || {}) } }
}

if (parentPort && workerData?.file) {
    try {
        const { default: Database } = await import('better-sqlite3')
        const db = new Database(workerData.file, { readonly: true, fileMustExist: true })
        const engine = createEngine(db, workerData)
        parentPort.on('message', ({ id, op, args }) => {
            try { parentPort.postMessage({ id, value: engine.run(op, args) }) } catch (e) { parentPort.postMessage({ id, error: String((e && e.message) || e).slice(0, 200) }) }
        })
        parentPort.postMessage({ ready: engine.info })
    } catch (e) {
        parentPort.postMessage({ failed: String((e && e.message) || e).slice(0, 200) })
    }
}
