// Sizes, cost and title lists of a batch. Pure; tested in test/all-roles-client.test.mjs.
export const MIN_SIZE = 1
export const MAX_SIZE = 100
export const sizeOf = (v) => { const n = Number(v); return Number.isInteger(n) && n >= MIN_SIZE && n <= MAX_SIZE ? n : 25 }
/** What a number of applications costs against the wallet, and what to add: never less than the smallest top-up. All in paise. */
export function batchCost({ size, ratePaise, balancePaise = 0, minStartPaise = 0, minTopupPaise = 0 }) {
    const cost = Math.max(0, size) * Math.max(0, ratePaise || 0)
    const short = Math.max(0, cost - Math.max(0, balancePaise))
    return { cost, add: short > 0 ? Math.max(short, minTopupPaise || 0) : 0, canStart: balancePaise >= Math.max(minStartPaise, ratePaise || 0) }
}

/** A better title list arrived while the user looks at the first one: keep every row and tick, add the new names. */
export function mergeTitles(cur, next, max = 25) {
    const seen = new Set(cur.map((x) => x.t.toLowerCase()))
    const extra = next.filter((x) => !seen.has(x.t.toLowerCase()))
    return extra.length && cur.length < max ? [...cur, ...extra].slice(0, max) : cur
}
/** All titles we may search: the ticked ones, and the close ones as a reserve. */
export const reachTitles = (list) => list.filter((x) => x.on || x.kind === 'close').map((x) => x.t)
