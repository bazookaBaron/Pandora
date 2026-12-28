// Small SVG / HTML charts of the market pages. One series each, one hue (--pop). Every value is reachable without
// hover: by label, by keyboard, or in the table under the chart. No animation, no chart library.
import { useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

export function DataTable({ caption, head, rows }) {
    return (
        <details className="mk-table-toggle">
            <summary>Show as a table<span className="sys-sr">: {caption}</span></summary>
            <div className="mk-scroll">
                <table className="mk-table">
                    <caption className="sys-sr">{caption}</caption>
                    <thead><tr>{head.map((h, i) => <th key={h} scope="col" className={i ? 'is-num' : undefined}>{h}</th>)}</tr></thead>
                    <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => (j ? <td key={j} className="is-num">{c}</td> : <th key={j} scope="row">{c}</th>))}</tr>)}</tbody>
                </table>
            </div>
        </details>
    )
}

function useWidth() {
    const ref = useRef(null)
    const [w, setW] = useState(0)
    useLayoutEffect(() => {
        const el = ref.current
        if (!el) return undefined
        setW(el.clientWidth)
        const ro = new ResizeObserver(([e]) => setW(e.contentRect.width))
        ro.observe(el)
        return () => ro.disconnect()
    }, [])
    return [ref, w]
}

const niceStep = (range) => {
    const p = 10 ** Math.floor(Math.log10(range / 3 || 1))
    return Math.max(1, [1, 2, 5, 10].find((m) => range / (m * p) <= 4) * p)
}
const short = (v) => (v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${+(v / 1e3).toFixed(2)}k` : String(v))

/**
 * A series over dates with gaps. `bars` draws columns from zero instead of a line.
 * points: [{ date, value | null }]; format(value) and when(date) make the text.
 */
export function TimeChart({ points, label, format, when, bars = false, height = 180 }) {
    const [ref, width] = useWidth()
    const [at, setAt] = useState(null)
    const last = points.length - 1
    const i = at === null ? last : Math.min(at, last)
    const values = points.map((p) => p.value).filter((v) => v !== null)
    const lo = bars ? 0 : Math.min(...values)
    const hi = Math.max(...values, lo + 1)
    const step = niceStep(bars ? hi : (hi - lo) * 1.2 || hi * 0.1)
    const y0 = bars ? 0 : Math.max(0, Math.floor((lo - (hi - lo) * 0.1) / step) * step)
    const y1 = Math.max(y0 + step, Math.ceil(hi / step) * step)
    const L = 40, R = 8, T = 8, B = 20
    const W = Math.max(width, 100) - L - R
    const H = height - T - B
    const slot = W / points.length
    const x = (k) => L + (bars ? slot * (k + 0.5) : last ? (W * k) / last : W / 2)
    const y = (v) => T + H - ((v - y0) / (y1 - y0)) * H
    const ticks = []
    for (let v = y0; v <= y1 + step / 2; v += step) ticks.push(v)
    let path = ''
    points.forEach((p, k) => { if (p.value !== null) path += `${k && points[k - 1].value !== null ? 'L' : 'M'}${x(k).toFixed(1)} ${y(p.value).toFixed(1)}` })
    const say = (p) => `${when(p.date)}: ${p.value === null ? 'no data' : format(p.value)}`
    const pick = (e) => {
        const box = e.currentTarget.getBoundingClientRect()
        const f = (e.clientX - box.left - L) / W
        setAt(Math.max(0, Math.min(last, bars ? Math.floor(f * points.length) : Math.round(f * last))))
    }
    const key = (e) => {
        const to = { ArrowLeft: i - 1, ArrowDown: i - 1, ArrowRight: i + 1, ArrowUp: i + 1, Home: 0, End: last }[e.key]
        if (to === undefined) return
        e.preventDefault()
        setAt(Math.max(0, Math.min(last, to)))
    }
    return (
        <figure className="mk-fig">
            <figcaption className="mk-fig-h"><span>{label}</span><span className="mk-read">{say(points[i])}</span></figcaption>
            <div ref={ref} className="mk-plot" style={{ height }} role="slider" tabIndex={0} aria-label={`${label}. Use the arrow keys to read each point.`}
                aria-valuemin={0} aria-valuemax={last} aria-valuenow={i} aria-valuetext={say(points[i])} onKeyDown={key} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setAt(null)}>
                {width > 0 && (
                    <svg width={width} height={height} aria-hidden="true">
                        {ticks.map((v) => <g key={v}><line className="mk-grid-line" x1={L} x2={L + W} y1={y(v)} y2={y(v)} /><text x={L - 6} y={y(v) + 4} textAnchor="end">{short(v)}</text></g>)}
                        <text x={L} y={height - 5}>{when(points[0].date)}</text>
                        <text x={L + W} y={height - 5} textAnchor="end">{when(points[last].date)}</text>
                        {bars ? points.map((p, k) => {
                            if (p.value === null) return null
                            const bw = Math.max(2, Math.min(18, slot - 2))
                            const top = y(p.value)
                            const r = Math.min(4, bw / 2, T + H - top)
                            const x0 = x(k) - bw / 2
                            return <path key={p.date} className={`mk-bar${k === i ? ' is-on' : ''}`} d={`M${x0} ${T + H}V${top + r}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${T + H}z`} />
                        }) : (
                            <>
                                <line className="mk-cross" x1={x(i)} x2={x(i)} y1={T} y2={T + H} />
                                <path className="mk-line" d={path} />
                                {points.map((p, k) => p.value !== null && (k === i || k === last || (points[k - 1]?.value ?? null) === null && (points[k + 1]?.value ?? null) === null)
                                    && <circle key={p.date} className="mk-dot" cx={x(k)} cy={y(p.value)} r={4} />)}
                            </>
                        )}
                    </svg>
                )}
            </div>
            <DataTable caption={label} head={['Date', label]} rows={points.map((p) => [when(p.date), p.value === null ? 'No data' : format(p.value)])} />
        </figure>
    )
}

/** Sorted or ordered horizontal bars. items: [{ key, label, value, text, sub, to }]; scale = the value of a full bar. */
export function Bars({ caption, items, head, scale }) {
    const max = scale || Math.max(1, ...items.map((i) => i.value || 0))
    return (
        <figure className="mk-fig">
            <ul className="mk-bars" aria-label={caption}>
                {items.map((i) => (
                    <li key={i.key}>
                        <span className="mk-bar-l">{i.to ? <Link to={i.to}>{i.label}</Link> : i.label}</span>
                        <span className="mk-bar-v">{i.text}</span>
                        <span className="mk-bar-t" aria-hidden="true"><i style={{ width: `${Math.max(1, Math.min(100, (100 * (i.value || 0)) / max))}%` }} /></span>
                        {i.sub && <small>{i.sub}</small>}
                    </li>
                ))}
            </ul>
            <DataTable caption={caption} head={head} rows={items.map((i) => [i.label, i.text])} />
        </figure>
    )
}

/** p25 - median - p75 on one shared scale. rows: [{ key, label, n, p25, p50, p75 }] */
export function PayRanges({ rows, format, caption }) {
    const lo = Math.min(...rows.map((r) => r.p25)) * 0.92
    const hi = Math.max(...rows.map((r) => r.p75)) * 1.04
    const pos = (v) => (100 * (v - lo)) / (hi - lo || 1)
    return (
        <figure className="mk-fig">
            <ul className="mk-ranges" aria-label={caption}>
                {rows.map((r) => (
                    <li key={r.key}>
                        <span className="mk-bar-l">{r.label}</span>
                        <span className="mk-bar-v">Middle <b>{format(r.p50)}</b></span>
                        <span className="mk-range" aria-hidden="true"><i style={{ left: `${pos(r.p25)}%`, width: `${pos(r.p75) - pos(r.p25)}%` }} /><em style={{ left: `${pos(r.p50)}%` }} /></span>
                        <small>Half of adverts are between {format(r.p25)} and {format(r.p75)}. From {r.n} adverts.</small>
                    </li>
                ))}
            </ul>
            <DataTable caption={caption} head={['Group', 'Lower quarter', 'Middle', 'Upper quarter', 'Adverts']} rows={rows.map((r) => [r.label, format(r.p25), format(r.p50), format(r.p75), r.n])} />
        </figure>
    )
}

/** One whole in named parts. parts: [{ key, label, n, unknown }]; the legend names every part and its share. */
export function Split({ parts, caption, percent }) {
    const shown = parts.filter((p) => p.n > 0)
    const total = shown.reduce((a, p) => a + p.n, 0)
    if (!total) return null
    let step = 0
    const tones = shown.map((p) => (p.unknown ? 'is-unknown' : `is-${Math.min(step++, 3)}`))
    return (
        <figure className="mk-fig">
            <div className="mk-split" aria-hidden="true">{shown.map((p, i) => <i key={p.key} className={tones[i]} style={{ flexGrow: p.n }} />)}</div>
            <ul className="mk-legend" aria-label={caption}>{shown.map((p, i) => <li key={p.key}><i className={tones[i]} aria-hidden="true" />{p.label} <b>{percent(p.n / total)}</b></li>)}</ul>
            <DataTable caption={caption} head={[caption, 'Jobs', 'Share']} rows={shown.map((p) => [p.label, p.n, percent(p.n / total)])} />
        </figure>
    )
}

export function Weekdays({ values, names, caption }) {
    const max = Math.max(1, ...values)
    return (
        <figure className="mk-fig">
            <ul className="mk-week" aria-label={caption}>
                {values.map((v, i) => (
                    <li key={names[i]}>
                        <span className="mk-week-n">{short(v)}</span>
                        <span className="mk-week-t" aria-hidden="true"><i style={{ height: `${(100 * v) / max}%` }} /></span>
                        <abbr title={names[i]}>{names[i].slice(0, 3)}</abbr>
                    </li>
                ))}
            </ul>
            <DataTable caption={caption} head={['Day', 'Jobs posted']} rows={values.map((v, i) => [names[i], v])} />
        </figure>
    )
}
