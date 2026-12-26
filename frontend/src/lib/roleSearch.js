// Role search over the catalogue (config/roleCatalog.json, loaded only by the pages that need it). Pure.

export const norm = (s) => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}+#.]+/gu, ' ').trim()

/** Fields most people come from, shown before "Show all". */
export const POPULAR_FIELDS = ['software', 'data_ai', 'sales', 'marketing', 'finance', 'hr', 'operations']

// Short forms people type for a role that is written out in the catalogue.
const SHORT = { sde: 'software engineer', swe: 'software engineer', hr: 'human resources hr', ca: 'chartered accountant', ba: 'business analyst', pm: 'product manager', ml: 'machine learning', qa: 'qa', bde: 'business development', ux: 'ux', ui: 'ui' }

function score(role, q, words) {
    const r = norm(role)
    if (r === q) return 100
    if (r.startsWith(q)) return 80
    const parts = r.split(' ')
    if (words.every((w) => parts.some((p) => p.startsWith(w)))) return 60
    if (r.includes(q)) return 40
    return 0
}

/**
 * Every matching role in ALL fields, best match first; the user's own field wins a tie.
 * -> [{ role, field, label }]
 */
export function searchRoles(fields, query, { fieldId = null, limit = 30 } = {}) {
    const q = norm(query)
    if (!q) return []
    const variants = [q, ...(SHORT[q] ? [SHORT[q]] : [])].map((v) => [v, v.split(' ')])
    const best = new Map()
    fields.forEach((f, fi) => f.roles.forEach((role, ri) => {
        const s = Math.max(...variants.map(([v, w]) => score(role, v, w)))
        if (!s) return
        const rank = s * 1000 + (f.id === fieldId ? 5000 : 0) - fi - ri / 100
        const old = best.get(role)
        if (!old || rank > old.rank) best.set(role, { role, field: f.id, label: f.label, rank })
    }))
    return [...best.values()].sort((a, b) => b.rank - a.rank).slice(0, limit).map(({ role, field, label }) => ({ role, field, label }))
}

/** "Add “…”": offered for anything typed that is not already a listed or picked role. */
export function canAdd(fields, query, picked = []) {
    const t = String(query || '').replace(/\s+/g, ' ').trim()
    if (t.length < 2 || t.length > 80 || !/\p{L}\p{M}*\p{L}/u.test(t)) return null
    const q = t.toLowerCase()
    if (picked.some((p) => p.toLowerCase() === q)) return null
    if (fields.some((f) => f.roles.some((r) => r.toLowerCase() === q))) return null
    return t
}

export function searchFields(fields, query) {
    const q = norm(query)
    if (!q) return fields
    const words = q.split(' ')
    const hit = (s) => { const p = norm(s).split(' '); return words.every((w) => p.some((x) => x.startsWith(w))) }
    const byName = fields.filter((f) => hit(f.label))
    return [...byName, ...fields.filter((f) => !byName.includes(f) && f.roles.some(hit))]
}
