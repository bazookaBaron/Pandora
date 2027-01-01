// Small pieces the charts share: text width without touching the layout, the picture's tiles, svg parts, the measured box.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { groupOf } from '../../nav.js'
import { short } from './model.js'

let pen
/** Width of a text in px. Node tests have no canvas: a guess does there. */
export function tw(s, px, weight = 500) {
    if (typeof document === 'undefined') return s.length * px * 0.5
    pen ||= document.createElement('canvas').getContext('2d')
    pen.font = `${weight} ${px}px "IBM Plex Sans Condensed",system-ui`
    return pen.measureText(s).width * 1.02
}
/** Lines that fit `max`, or null when one word is wider. */
export function wrap(s, px, max, weight = 600) {
    const out = []
    let line = ''
    for (const word of s.split(' ')) {
        const next = line ? `${line} ${word}` : word
        if (tw(next, px, weight) <= max) { line = next; continue }
        if (tw(word, px, weight) > max) return null
        if (line) out.push(line)
        line = word
    }
    return [...out, line]
}
export function cut(s, max, px = 13) {
    if (tw(s, px) <= max) return s
    while (s && tw(`${s}…`, px) > max) s = s.slice(0, -1)
    return `${s.trim()}…`
}

// ── the picture: a treemap in groups
function squarify(items, x, y, w, h) {
    const out = []
    let list = items.filter((i) => i.v > 0).sort((p, q) => q.v - p.v)
    const k = (w * h) / list.reduce((a, i) => a + i.v, 0)
    list = list.map((i) => ({ ...i, area: i.v * k }))
    const sum = (row) => row.reduce((a, i) => a + i.area, 0)
    const worst = (row, side) => { const t = sum(row); return Math.max(...row.map((i) => Math.max((side * side * i.area) / (t * t), (t * t) / (side * side * i.area)))) }
    while (list.length) {
        const side = Math.min(w, h)
        const row = [list.shift()]
        while (list.length && worst([...row, list[0]], side) <= worst(row, side)) row.push(list.shift())
        const deep = sum(row) / side
        let at = 0
        for (const i of row) {
            const len = i.area / deep
            out.push(w >= h ? { ...i, x, y: y + at, w: deep, h: len } : { ...i, x: x + at, y, w: len, h: deep })
            at += len
        }
        if (w >= h) { x += deep; w -= deep } else { y += deep; h -= deep }
    }
    return out
}
/** Largest type in which a name and its number fit a tile, or null. */
export function fit(name, w, h) {
    for (const [a, b] of [[19, 30], [16, 22], [14, 17], [13, 14], [12, 13]]) {
        const lines = wrap(name, a, w - 13)
        if (lines && lines.length * a * 1.12 + b * 1.15 + 9 <= h && (a < 16 || w * h > a * a * 42)) return { a, b, lines }
    }
    return null
}
const HEAD = 19
const GAP = 5
/**
 * fields [{ k, o }] -> { tiles, heads, fold }. Group heads take room, so the groups' sizes are corrected until every tile has the same pixels per job.
 * Professions too small for their name go into one "more" tile (fold).
 */
export function plan(fields, w, h) {
    w += GAP; h += GAP
    const all = fields.map((f) => ({ k: f.k, v: f.o, f, g: groupOf(f.k) }))
    const add = (list) => list.reduce((a, i) => a + i.v, 0)
    let fold = []
    for (let guard = 0; guard < all.length + 1; guard++) {
        const live = all.filter((i) => !fold.includes(i))
        const groups = [...new Set(live.map((i) => i.g))].map((g) => { const items = live.filter((i) => i.g === g); return { g, items, v: add(items) } })
        if (fold.length) groups.push({ g: 'rest', items: [{ k: 'rest', v: add(fold), g: 'rest' }], v: add(fold) })
        const extra = groups.map(() => 0)
        const total = add(groups)
        let box = []
        for (let i = 0; i < 24; i++) {
            const k = (w * h - extra.reduce((a, b) => a + b, 0)) / total
            box = squarify(groups.map((g, j) => ({ j, v: g.v * k + extra[j] })), 0, 0, w, h)
            for (const b of box) extra[b.j] = extra[b.j] * 0.4 + (b.w * (groups[b.j].g === 'rest' ? 0 : HEAD) + GAP * (b.w + b.h - GAP)) * 0.6
        }
        const heads = []
        const tiles = []
        for (const b of box) {
            const g = groups[b.j]
            const top = g.g === 'rest' ? 0 : HEAD
            heads.push({ g: g.g, x: b.x, y: b.y, w: b.w - GAP, v: g.v })
            tiles.push(...squarify(g.items, b.x, b.y + top, Math.max(4, b.w - GAP), Math.max(4, b.h - top - GAP)))
        }
        const bad = tiles.filter((t) => t.k !== 'rest' && !fit(short(t.k), t.w - 2, t.h - 2)).sort((a, b) => a.v - b.v)[0]
        const rest = tiles.find((t) => t.k === 'rest')
        if (!bad && rest && (rest.w < 62 || rest.h < 44) && live.length > 1) { fold.push(live.reduce((a, b) => (b.v < a.v ? b : a))); continue }
        if (!bad) return { tiles, heads, fold: fold.sort((a, b) => b.v - a.v) }
        fold.push(all.find((i) => i.k === bad.k))
        const least = Math.min(...fold.map((i) => i.v))
        fold = [...fold, ...all.filter((i) => i.v <= least && !fold.includes(i))]
    }
    return { tiles: [], heads: [], fold }
}

// ── svg
export const Cur = createContext('')
/** One thing to click in a chart; the page opens its numbers. */
export function Mark({ k, label, children }) {
    const cur = useContext(Cur)
    return <g className={`nm-m${k === cur ? ' cur' : ''}`} data-k={k} role="button" tabIndex={0} aria-label={label}>{children}</g>
}
export const Svg = ({ w, h, label, className = '', children }) => <svg className={`nm-s ${className}`} width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="group" aria-label={label}>{children}</svg>
/** Round steps for an axis, at most four. */
export const nice = (m) => { const p = 10 ** Math.floor(Math.log10(m / 4.2)); return [1, 2, 2.5, 5, 10].map((x) => x * p).find((x) => m / x <= 4.2) }
/** The same for percentages: never a half percent between two labels. Takes and gives shares. */
export const nicePct = (m) => { const s = nice(m * 100); return (s < 1 ? 1 : s === 2.5 ? 5 : s) / 100 }

/** [ref, width, height] of an element; drawn again when its size or the font changes. */
export function useBox() {
    const ref = useRef(null)
    const [box, setBox] = useState([0, 0])
    const [, redraw] = useState(0)
    useLayoutEffect(() => {
        const el = ref.current
        const read = () => setBox((old) => (Math.abs(old[0] - el.clientWidth) < 1 && Math.abs(old[1] - el.clientHeight) < 1 ? old : [el.clientWidth, el.clientHeight]))
        read()
        const ro = new ResizeObserver(read)
        ro.observe(el)
        return () => ro.disconnect()
    }, [])
    useEffect(() => {
        let on = true
        Promise.all([500, 600].map((w) => document.fonts?.load(`${w} 13px "IBM Plex Sans Condensed"`))).then(() => on && redraw(1)).catch(() => {})
        return () => { on = false }
    }, [])
    return [ref, ...box]
}
