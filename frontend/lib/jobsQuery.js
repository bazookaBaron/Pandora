/**
 * Pure rules of the jobs search: what a request may ask for, how typed text becomes a safe text query, and page cursors.
 * No database here, so all of it is unit-tested (test/jobs-query.test.mjs).
 */
export const PAGE_SIZE = 25
export const PAGES_GUEST = 4
export const PAGES_MEMBER = 20
export const MAX_TEXT = 100
export const MAX_WORDS = 12
export const MAX_CHOICES = 20
export const NOT_STATED = 'none'
export const KEY_RE = /^[0-9a-f]{16}$/
/** office = the wanted field first, then tech, product and corporate jobs, then the others; newest first inside each. */
export const SORTS = ['newest', 'best', 'office']
/** posted filter -> seconds */
export const POSTED = { '24h': 86_400, '3d': 3 * 86_400, '7d': 7 * 86_400 }
/** Filters that take several values. The value must look like an id: letters, digits and a few signs. */
export const MULTI = ['country', 'group', 'field', 'role', 'city', 'company', 'mode', 'level', 'type']
/** Counted by /facets, in this order. */
export const FACETS = [...MULTI, 'posted', 'pay', 'auto_apply']

/**
 * Kinds of work, the same as GROUPS and FIELD_GROUP in the crawler's search_labels.py. A file with a job_group column says the kind of each job
 * (it also looks at the title); for an older file it comes from the field here.
 */
export const GROUPS = { tech: 'Tech', product_design: 'Product and design', corporate: 'Corporate', other: 'Other' }
export const OFFICE_GROUPS = ['tech', 'product_design', 'corporate']
const IN_GROUP = {
    tech: 'software data_ai devops_it qa security erp_crm',
    product_design: 'product_project design',
    corporate: 'sales marketing content finance banking hr legal support operations supply_chain consulting',
    other: 'healthcare pharma education mechanical construction energy retail hospitality trades public',
}
export const FIELD_GROUP = Object.fromEntries(Object.entries(IN_GROUP).flatMap(([g, ids]) => ids.split(' ').map((id) => [id, g])))

const VALUE_RE = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._&'+:|()/-]{0,99}$/u

// ── typed text ──────────────────────────────────────────────────────
/** Groups of the same meaning, reviewed by hand. Never add words that only overlap ("developer" is not "engineer"). */
const SAME = [
    ['software engineer', 'sde', 'swe'],
    ['software engineer in test', 'sdet'],
    ['site reliability engineer', 'sre'],
    ['machine learning', 'ml'],
    ['artificial intelligence', 'ai'],
    ['quality assurance', 'qa'],
    ['business analyst', 'ba'],
    ['database administrator', 'dba'],
    ['front end', 'frontend'],
    ['back end', 'backend'],
    ['full stack', 'fullstack'],
    ['javascript', 'js'],
    ['typescript', 'ts'],
    ['kubernetes', 'k8s'],
    ['registered nurse', 'rn'],
    ['licensed practical nurse', 'lpn'],
    ['certified nursing assistant', 'cna'],
    ['nurse practitioner', 'np'],
    ['physical therapist', 'physiotherapist'],
    ['doctor', 'physician'],
    ['certified public accountant', 'cpa'],
    ['chartered accountant', 'ca'],
    ['financial planning and analysis', 'fp&a'],
    ['human resources', 'hr'],
    ['customer service representative', 'csr'],
    ['business development representative', 'bdr'],
    ['sales development representative', 'sdr'],
    ['chief executive officer', 'ceo'],
    ['chief financial officer', 'cfo'],
    ['chief technology officer', 'cto'],
    ['vice president', 'vp'],
    ['heating ventilation and air conditioning', 'hvac'],
    ['commercial driver', 'cdl'],
    ['senior', 'sr'],
    ['junior', 'jr'],
    ['manager', 'mgr'],
    ['assistant', 'asst'],
    ['part time', 'parttime'],
    ['internship', 'intern'],
    ['bengaluru', 'bangalore'],
    ['gurugram', 'gurgaon'],
    ['mumbai', 'bombay'],
    ['new york', 'nyc'],
    ['united kingdom', 'uk'],
    ['united states', 'usa'],
]
const SAME_BY_TEXT = new Map(SAME.flatMap((g) => g.map((t) => [t, g])))
const LONGEST = Math.max(...SAME.flat().map((t) => t.split(' ').length))
/** Words of a sentence, not of an advert: "nurse jobs in Dallas". */
const FILLER = new Set('a an and at for from in near of on or the to with job jobs vacancy vacancies opening openings hiring careers'.split(' '))

export function cleanText(v) {
    return typeof v === 'string' ? v.normalize('NFKC').replace(/[\p{C}\p{Z}]+/gu, ' ').trim().slice(0, MAX_TEXT).trim().toLowerCase() : ''
}

const hasLetters = (w) => /[\p{L}\p{N}]/u.test(w)
// Always a quoted string: AND, OR, NEAR, *, ^, : and brackets typed by a visitor are plain text.
const quote = (t, prefix = false) => `"${t.replace(/"/g, ' ').trim()}"${prefix ? '*' : ''}`

/** The words of a search, joined where they mean one thing: [{ text, same: [...] }] */
export function wordsOf(input) {
    let words = cleanText(input).replace(/["“”„,;()[\]{}|\\]/g, ' ').split(' ').filter(hasLetters)
    const real = words.filter((w) => !FILLER.has(w))
    if (real.length) words = real
    words = words.slice(0, MAX_WORDS)
    const out = []
    for (let i = 0; i < words.length;) {
        let n = Math.min(LONGEST, words.length - i)
        for (; n > 0; n--) if (SAME_BY_TEXT.has(words.slice(i, i + n).join(' '))) break
        const t = words.slice(i, i + Math.max(1, n)).join(' ')
        out.push({ text: t, same: n > 0 ? SAME_BY_TEXT.get(t) : [t] })
        i += Math.max(1, n)
    }
    return out
}

/** FTS5 query, or null for no usable text. any = one of the words is enough. typing = the last word may be unfinished. */
export function matchQuery(input, { any = false, typing = true } = {}) {
    const words = wordsOf(input)
    if (!words.length) return null
    const parts = words.map((w, i) => {
        const open = typing && i === words.length - 1 && w.text.replace(/[^\p{L}\p{N}]/gu, '').length >= 2 // "c++" is the word c, not every word with c
        const list = w.same.map((s) => quote(s, open && s === w.text))
        return list.length > 1 ? `(${list.join(' OR ')})` : list[0]
    })
    return parts.join(any ? ' OR ' : ' AND ')
}

// ── request ─────────────────────────────────────────────────────────
const bad = (message) => { throw Object.assign(new Error(message), { status: 400, code: 'invalid_input' }) }
const one = (q, name) => {
    const v = q[name]
    if (v === undefined || v === '') return undefined
    if (typeof v !== 'string') bad(`Send ${name} once.`)
    return v
}

/** `?mode=remote,hybrid` or `?mode=remote&mode=hybrid` -> sorted unique ids */
function many(q, name) {
    const v = q[name]
    if (v === undefined || v === '') return undefined
    const raw = Array.isArray(v) ? v : [v]
    if (!raw.every((x) => typeof x === 'string')) bad(`${name} is not valid.`)
    const list = [...new Set(raw.flatMap((x) => x.split(',')).map((x) => x.trim()).filter(Boolean))].sort()
    if (list.length > MAX_CHOICES) bad(`Choose at most ${MAX_CHOICES} for ${name}.`)
    if (!list.every((x) => VALUE_RE.test(x))) bad(`${name} is not valid.`)
    return list.length ? list : undefined
}

function flag(q, name) {
    const v = one(q, name)
    if (v === undefined || v === '0') return undefined
    return v === '1' ? true : bad(`${name} must be 1.`)
}

/** Text and filters, in a fixed order so equal requests share one cache entry. Throws { status: 400 }. */
export function parseFilters(query) {
    const raw = one(query, 'q')
    if (raw && raw.length > MAX_TEXT) bad(`Search text can have at most ${MAX_TEXT} characters.`)
    const f = {}
    const q = cleanText(raw)
    if (q && wordsOf(q).length) f.q = q
    for (const name of MULTI) {
        const v = many(query, name)
        if (v) f[name] = v
    }
    const posted = one(query, 'posted')
    if (posted !== undefined && posted !== 'any') {
        if (!Object.hasOwn(POSTED, posted)) bad('posted must be 24h, 3d or 7d.')
        f.posted = posted
    }
    if (flag(query, 'pay')) f.pay = true
    if (flag(query, 'auto_apply')) f.auto_apply = true
    return f
}

export function parseSort(query, filters) {
    const s = one(query, 'sort')
    if (s !== undefined && !SORTS.includes(s)) bad('sort must be newest, best or office.')
    return filters.q ? s || 'best' : s === 'office' ? s : 'newest'
}
/** The field that sort=office puts before all others. */
export function parseFirst(query, sort) {
    const v = one(query, 'first')
    if (v !== undefined && !Object.hasOwn(FIELD_GROUP, v)) bad('first must be a field.')
    return sort === 'office' ? v : undefined
}

// ── cursor: which file, which page ──────────────────────────────────
export const encodeCursor = (version, page) => Buffer.from(`${version}.${page}`).toString('base64url')
export function decodeCursor(v) {
    if (v === undefined || v === '') return null
    const m = typeof v === 'string' && v.length <= 60 ? /^([A-Za-z0-9]{1,32})\.(\d{1,4})$/.exec(Buffer.from(v, 'base64url').toString('latin1')) : null
    if (!m || Number(m[2]) < 1) bad('cursor is not valid.')
    return { version: m[1], page: Number(m[2]) }
}

// ── spelling ────────────────────────────────────────────────────────
/** Edits between two words (a swapped pair counts once); stops above max. */
export function distance(a, b, max = 2) {
    if (Math.abs(a.length - b.length) > max) return max + 1
    let before = []
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
    for (let i = 1; i <= a.length; i++) {
        const row = [i]
        for (let j = 1; j <= b.length; j++) {
            row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1)
        }
        if (Math.min(...row) > max) return max + 1
        before = prev
        prev = row
    }
    return prev[b.length]
}

/** "regstered nurs" -> "registered nurse", or null. known: Map word -> how many jobs use it. */
export function correct(input, known) {
    let changed = false
    const words = cleanText(input).split(' ').filter(hasLetters).map((w) => {
        if (w.length < 4 || /\d/.test(w) || known.has(w) || FILLER.has(w) || SAME_BY_TEXT.has(w)) return w
        const max = w.length >= 8 ? 2 : 1
        let best = null
        for (const [k, n] of known) {
            if (k[0] !== w[0] && k[1] !== w[1]) continue
            const d = distance(w, k, max)
            if (d <= max && (!best || d < best.d || (d === best.d && n > best.n))) best = { k, d, n }
        }
        if (!best) return w
        changed = true
        return best.k
    })
    return changed ? words.join(' ') : null
}
