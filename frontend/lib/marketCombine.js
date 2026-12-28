/**
 * Adds the rows of several roles or fields into one, for the tech view and the field pages. Only things that add up are
 * added. A company hiring in two fields would count twice, so companies stay unknown (null), and so do medians.
 */
import { changeOfDays, finite } from './marketMath.js'

const sum = (rows, k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0)
const group = (rows, key) => {
    const by = new Map()
    for (const r of rows) (by.get(r[key]) || by.set(r[key], []).get(r[key])).push(r)
    return [...by].sort(([a], [b]) => (a < b ? -1 : 1))
}
/** Share weighted by open jobs, over the rows that know it. */
function weighted(rows, k) {
    const known = rows.filter((r) => r[k] !== null && r[k] !== undefined && r.open > 0)
    const open = sum(known, 'open')
    return open ? known.reduce((a, r) => a + Number(r[k]) * r.open, 0) / open : null
}

/** market_past rows of several roles -> one row a week. Middle pay of a mix cannot be known from middles. */
export const combinePast = (rows) => group(rows, 'week').map(([week, list]) => ({
    week, open: sum(list, 'open'), new: sum(list, 'new'), remote_share: weighted(list, 'remote_share'), pay_usd_p50: null, part: Math.max(...list.map((r) => r.part)),
}))

export const combineDays = (rows) => group(rows, 'day').map(([day, l]) => ({
    day, open: sum(l, 'open'), new: sum(l, 'new'), closed: sum(l, 'closed'), companies: null, remote: sum(l, 'remote'), lfl_now: sum(l, 'lfl_now'), lfl_prev: sum(l, 'lfl_prev'),
}))

export const combineWeeks = (rows) => group(rows, 'week').map(([week, l]) => {
    const fair = l.filter((r) => Number(r.lfl) > 0 && r.open > 0)
    const before = fair.reduce((a, r) => a + r.open / Number(r.lfl), 0)
    return { week, days: Math.max(...l.map((r) => r.days || 0)), open: sum(l, 'open'), new: sum(l, 'new'), closed: sum(l, 'closed'), companies: null, remote: sum(l, 'remote'), lfl: before ? sum(fair, 'open') / before : null }
})

const addKeys = (blocks, keys) => (blocks.length ? Object.fromEntries(keys.map((k) => [k, sum(blocks, k)])) : undefined)

/** market_now rows of several fields -> one row. `days` are the combined daily rows, for the change. */
export function combineNow(rows, days, { role, label }) {
    const of = (k) => rows.map((r) => r.stats?.[k]).filter(Boolean)
    const exps = of('exp').filter((e) => e.bands)
    const names = [...new Set(exps.flatMap((e) => e.bands.map((b) => b.k)))]
    const bands = names.map((k) => ({ k, n: exps.reduce((a, e) => a + (e.bands.find((b) => b.k === k)?.n || 0), 0) }))
    const stated = bands.reduce((a, b) => a + b.n, 0)
    const weekdays = of('weekdays').filter((w) => w.length === 7)
    const stats = {
        fresh: addKeys(of('fresh').filter((f) => finite(f.known)), ['known', 'd1', 'd3', 'd7']),
        weekdays: weekdays.length ? weekdays[0].map((_, i) => weekdays.reduce((a, w) => a + (w[i] || 0), 0)) : undefined,
        visa: addKeys(of('visa'), ['n', 'yes', 'no']), degree: addKeys(of('degree'), ['n', 'required']), ai: addKeys(of('ai'), ['n', 'yes']),
        exp: stated ? { n: stated, bands } : undefined,
    }
    return {
        role, label, kind: 'all', field: null, open: sum(rows, 'open'), new7: sum(rows, 'new7'), closed7: sum(rows, 'closed7'), companies: null,
        change30: changeOfDays(days.slice(-30)), remote_share: weighted(rows, 'remote_share'),
        entry_share: stated ? (bands.find((b) => b.k === '0-2')?.n || 0) / stated : null,
        stats: Object.fromEntries(Object.entries(stats).filter(([, v]) => v !== undefined)),
    }
}
