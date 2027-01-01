// The six charts under the picture, and the comparison of two professions.
// Each takes the width and m = { v, f, r, e, fe, c, go } (see Market.jsx) and gives { h, s, b, t, x } or null when there is nothing to show.
import { MIN_SAMPLE } from '../../../../lib/marketMath.js'
import { groupOf } from '../../nav.js'
import { Mark, Svg, cut, nice, nicePct, tw, wrap } from './draw.jsx'
import { BOX, GEO, cities } from './geo.js'
import { PLACE, YEARS, change, day, history, hue, isOffice, listed, low, many, money, nf, pct, roleHistory, short, signedPct } from './model.js'

const NARROW = 480
export const whose = (m) => (m.r ? m.r.l : m.f ? low(short(m.f)) : '')
const spaced = (s) => (s ? `${s} ` : '')
const fx = (n) => +n.toFixed(1)
const Rect = ({ x, y, w, h, ...o }) => <rect x={fx(x)} y={fx(y)} width={fx(Math.max(0, w))} height={fx(Math.max(0, h))} {...o} />
const Line = ({ a, b, c, d, ...o }) => <line x1={fx(a)} y1={fx(b)} x2={fx(c)} y2={fx(d)} {...o} />
const Text = ({ x, y, end, mid, children, ...o }) => <text x={fx(x)} y={fx(y)} textAnchor={end ? 'end' : mid ? 'middle' : undefined} {...o}>{children}</text>
const Hit = (p) => <Rect className="hit" {...p} />
const clash = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]

// ── 1 roles: how many, and how fast they change
function rolesFigure(w, m) {
    const { v } = m
    const list = v.roles.filter((r) => (m.f ? r.f === m.f : isOffice(r.f)))
    const all = list.length ? list : v.roles
    if (!all.length) return null
    const me = m.r && all.find((r) => r.k === m.r.k)
    const fresh = all.some((r) => r.n !== null)
    const val = (r) => (fresh ? (r.n === null ? null : r.n / r.o) : r.g)
    const span = change(m.f ? history(v.past.map((x, i) => ({ ...x, open: v.sums.get(m.f)?.[i] ?? null }))) : v.weeks)
    const t = { head: ['Role', 'Open', fresh ? `New ${v.when}` : span ? `Since ${day(span.from)}` : null].filter(Boolean), rows: all.slice(0, 12).map((r) => [r.l, nf(r.o), ...(fresh || span ? [fresh ? (r.n === null ? '' : nf(r.n)) : r.g === null ? '' : signedPct(r.g)] : [])]), links: all.slice(0, 12).map((r) => r.k) }
    const big = all.filter((r) => r.o >= 10 && val(r) !== null)
    const pool = big.slice(0, 15)
    const some = big.slice(0, w < NARROW ? 9 : 15)
    const fast = pool.reduce((a, r) => (!a || val(r) > val(a) ? r : a), null)
    if (fast && !some.includes(fast)) some.push(fast)
    if (me && val(me) !== null && !some.includes(me) && me.o >= 10) some.push(me)
    if (some.length < 4 || (!fresh && !span)) return bars(w, m, all, me, t)

    const avg = fresh ? (m.f ? m.fe?.n / m.fe?.o : v.all.n / v.all.o) : span.v
    const H = w < NARROW ? 300 : 360
    const [L, B, Tp, Rt] = [fresh ? 34 : 42, 34, 22, 14]
    const ys = some.map(val)
    let top = Math.max(fresh ? 0.1 : 0, ...ys) * 1.12
    const bottom = fresh ? 0 : Math.min(0, ...ys) * 1.15
    top = Math.max(top, bottom + 0.04)
    const x0 = Math.log(Math.min(...some.map((r) => r.o)) * 0.82)
    const x1 = Math.log(Math.max(...some.map((r) => r.o)) * 1.25)
    const X = (n) => L + ((Math.log(n) - x0) / (x1 - x0)) * (w - L - Rt)
    const Y = (n) => H - B - ((n - bottom) / (top - bottom)) * (H - B - Tp)
    const most = some.reduce((a, r) => (r.o > a.o ? r : a))
    const hi = (r) => (me ? r === me : r === fast || r === most)
    const step = nicePct(top - bottom)
    const rows = []
    for (let i = Math.ceil(bottom / step - 1e-9); i * step <= top; i++) rows.push(i * step)
    const ticks = (by) => [10, 100, 1e3, 1e4, 1e5].flatMap((n) => by.map((k) => k * n)).filter((n) => Math.log(n) > x0 && Math.log(n) < x1)
    const cols = ticks([1, 2, 5]).length > 1 ? ticks([1, 2, 5]) : ticks([1, 1.2, 1.5, 2, 3, 4, 5, 6, 8])
    const pts = some.map((r) => ({ r, x: X(r.o), y: Y(val(r)) }))
    const taken = pts.map((p) => [p.x - 8, p.y - 8, p.x + 8, p.y + 8])
    const say = (n) => (fresh ? pct(n) : signedPct(n))
    let line = null
    if (avg > bottom && avg < top) {
        const s = `${m.f ? (fresh ? 'average' : 'all of them') : fresh ? 'average' : 'all jobs'} ${say(avg)}`
        const len = tw(s, 12) + 4
        const x = [w - Rt - len, L + 4, w * 0.6, w * 0.4, w * 0.25].find((q) => !taken.some((b) => clash([q, Y(avg) - 16, q + len, Y(avg)], b))) ?? L + 4
        taken.push([x, Y(avg) - 15, x + len, Y(avg) - 1])
        line = <><Line a={L} b={Y(avg)} c={w - Rt} d={Y(avg)} className="ref" /><Text x={x} y={Y(avg) - 5} className="ax">{s}</Text></>
    }
    const yName = fresh ? `share new ${v.when}` : `change since ${day(span.from)}`
    taken.push([L, 0, L + tw(yName, 12) + 8, 15])
    const names = new Map()
    for (const p of [...pts].sort((a, b) => hi(b.r) - hi(a.r) || b.r.o - a.r.o)) {
        const len = tw(p.r.l, 13, 600) + 2
        for (const [lx, ly, an] of [[p.x + 11, p.y + 4, 's'], [p.x - 11, p.y + 4, 'e'], [p.x, p.y - 12, 'm'], [p.x, p.y + 21, 'm'], [p.x + 6, p.y - 11, 's'], [p.x + 6, p.y + 20, 's'], [p.x - 6, p.y - 11, 'e'], [p.x - 6, p.y + 20, 'e']]) {
            const l = an === 's' ? lx : an === 'e' ? lx - len : lx - len / 2
            const b = [l, ly - 11, l + len, ly + 3]
            if (b[0] < L || b[2] > w || b[1] < 0 || b[3] > H - B + 2 || taken.some((q, i) => pts[i] !== p && clash([b[0] - 2, b[1], b[2] + 2, b[3]], q))) continue
            taken.push(b)
            names.set(p, [lx, ly, an])
            break
        }
    }
    const without = all.filter((r) => r.o >= 10 && val(r) === null)
    const group = m.f ? '' : 'Of tech and office roles, '
    const since = span && day(span.from, true)
    const h = me && val(me) !== null
        ? fresh ? `${me.l}: ${pct(val(me))} of openings are new, against ${pct(avg)} on average` : `${me.l}: ${signedPct(val(me)) || 'no change'} since ${since}, against ${signedPct(avg) || 'no change'} for all ${low(short(m.f))} jobs`
        : fast === most ? `${group}${most.l} is the biggest and ${fresh ? 'the freshest' : val(fast) > 0 ? 'growing fastest' : 'holding up best'}`
            : `${group}${most.l} has the most jobs, ${fast.l} ${fresh ? 'is adding them fastest' : val(fast) > 0 ? `grew most since ${since}` : `fell least since ${since}`}`
    return {
        h, s: `Right means more open jobs, up means ${fresh ? 'more of them are new' : 'the weekly count grew more'}.${m.f ? '' : ' Colours are the profession groups above.'}${!fresh && without.length ? ` No weekly count for ${listed(without.slice(0, 3).map((r) => r.l))}${without.length > 3 ? ` and ${without.length - 3} more` : ''}.` : ''}`, t,
        b: (
            <Svg w={w} h={H} label={`Roles by open jobs and ${yName}`}>
                {rows.map((n) => <g key={n}><Line a={L} b={Y(n)} c={w - Rt} d={Y(n)} className={Math.abs(n) < 1e-6 ? 'base' : 'gr'} /><Text x={L - 6} y={Y(n) + 4} end className="ax">{fresh ? `${Math.round(n * 100)}%` : tick(n)}</Text></g>)}
                {cols.map((n) => <Text key={n} x={X(n)} y={H - B + 17} mid className="ax">{nf(n)}</Text>)}
                <Text x={w - Rt} y={H - 2} end className="ax">open jobs</Text>
                <Text x={L + 4} y={11} className="ax">{yName}</Text>
                {line}
                {pts.filter((p) => hi(p.r) || names.has(p)).map((p) => {
                    const q = names.get(p)
                    return (
                        <Mark key={p.r.k} k={`role:${p.r.k}`} label={`${p.r.l}, ${nf(p.r.o)} open, ${fresh ? `${pct(val(p.r))} new ${v.when}` : `${signedPct(val(p.r)) || 'no change'} since ${since}`}`}>
                            <circle cx={fx(p.x)} cy={fx(p.y)} r="17" className="hit" />
                            <circle cx={fx(p.x)} cy={fx(p.y)} r={hi(p.r) ? 7 : 5.5} className={`${m.f ? (hi(p.r) ? 'hi' : 'lo') : 'gd'} ring`} style={{ '--g': hue(p.r.f) }} />
                            {q && <Text x={q[0]} y={q[1]} end={q[2] === 'e'} mid={q[2] === 'm'} className={`${hi(p.r) ? 'b' : 'm'} halo`}>{p.r.l}</Text>}
                        </Mark>
                    )
                })}
            </Svg>
        ),
    }
}
const tick = (n) => `${n > 1e-6 ? '+' : n < -1e-6 ? '−' : ''}${Math.round(Math.abs(n) * 100)}%`
/** Too few roles for a cloud: one line each. */
function bars(w, m, all, me, t) {
    const a = all.slice(0, 7)
    if (me && !a.includes(me)) a.push(me)
    const max = Math.max(...a.map((r) => r.o))
    const lw = Math.min(w * 0.46, Math.max(...a.map((r) => tw(r.l, 13))) + 12)
    const X = (n) => lw + (n / max) * (w - lw - 50)
    return {
        h: all.length === 1 ? `${a[0].l} is the only role open` : `${m.f ? '' : 'Of tech and office roles, '}${a[0].l} has the most openings`, s: 'Open jobs by role.', t,
        b: (
            <Svg w={w} h={a.length * 32 + 4} label="Open jobs by role">
                {a.map((r, i) => {
                    const y = i * 32 + 18
                    const hi = me ? r === me : !i
                    return <Mark key={r.k} k={`role:${r.k}`} label={`${r.l}, ${nf(r.o)} open`}><Hit x={0} y={y - 16} w={w} h={32} /><Text x={0} y={y + 4} className={hi ? 'b' : undefined}>{cut(r.l, lw - 8)}</Text><Line a={lw} b={y} c={X(r.o)} d={y} className="stem" /><circle cx={fx(X(r.o))} cy={y} r="6" className={hi ? 'hi' : 'lo'} /><Text x={X(r.o) + 11} y={y + 4} className="b">{nf(r.o)}</Text></Mark>
                })}
            </Svg>
        ),
    }
}

// ── 2 pay: ranges, or an honest picture of how rarely it is stated
/** Every pay row the page can draw: key -> { l, p }. p = { n, p25, p50, p75, cur } */
export function payRows(m) {
    const all = m.v.all
    const chain = [[m.e, m.r ? m.r.l : m.f ? short(m.f) : 'All jobs', 'pay:me'], ...(m.r && m.fe ? [[m.fe, short(m.f), 'pay:field']] : []), ...(m.f ? [[all, 'All professions', 'pay:all']] : [])].filter(([x]) => x?.pay)
    if (!chain.length) return { rows: [], own: false }
    const own = chain[0][0] === m.e
    const [x, l, k] = chain[0]
    const years = YEARS.flatMap(([id, name]) => { const b = (x.pay.by_exp || []).find((y) => y.k === id && y.p25 && y.p50 && y.p75); return b ? [{ k: `pay:y${id}`, l: `${name} years`, p: { ...b, cur: x.pay.cur }, dim: !own, year: name }] : [] })
    return { own, src: x, rows: [{ k, l, p: x.pay, dim: !own }, ...years, ...(own ? chain.slice(1).map(([y, name, key]) => ({ k: key, l: name, p: y.pay, dim: true })) : [])] }
}
/** India: a few dozen adverts out of thousands say what they pay. */
export const payRare = (v) => v.all.payN !== null && v.all.payN / v.all.o < 0.02
function payFigure(w, m) {
    const { v } = m
    if (v.week) return null
    const x = m.c !== 'US' && m.seen('US') ? <button type="button" className="nm-lk" onClick={() => m.go({ c: 'US' })}>See {spaced(whose(m))}pay in the US</button> : null
    if (payRare(v)) {
        const n = v.all.payN
        if (!n) return { h: 'Pay is not stated', s: `None of ${nf(v.all.o)} open jobs in ${PLACE[m.c]} give a figure we can read.`, x }
        const per = Math.round(v.all.o / n)
        const dots = Math.min(per, 600)
        const cols = Math.max(24, Math.min(36, Math.floor(w / 13)))
        const step = Math.min(w / cols, 14)
        const lines = Math.ceil(dots / cols)
        const on = Math.floor(cols * Math.min(3, lines - 1) + cols * 0.62)
        return {
            h: `Pay is almost never stated: 1 job in ${nf(per)}`, s: `Only ${nf(n)} of ${nf(v.all.o)} open jobs in ${PLACE[m.c]} give a figure, too few for a fair range. So we show none.`, x,
            b: <Svg w={w} h={fx(lines * step + 2)} label={`One dot in ${nf(per)} is filled`}><Mark k="pay:none" label={`${nf(n)} of ${nf(v.all.o)} jobs state pay`}><Hit x={0} y={0} w={w} h={lines * step} />{Array.from({ length: dots }, (_, i) => <circle key={i} cx={fx(((i % cols) + 0.5) * step)} cy={fx((Math.floor(i / cols) + 0.5) * step)} r={fx(step * 0.32)} className={i === on ? 'hi' : 'dim'} />)}</Mark></Svg>,
        }
    }
    const { rows, own, src } = payRows(m)
    if (!rows.length) return { h: 'Too few jobs state pay to show a range', s: '', x }
    const M = (n) => money(n, src.pay.cur)
    const max = Math.max(...rows.map((r) => r.p.p75))
    const min = Math.min(...rows.map((r) => r.p.p25))
    const lw = Math.min(w * 0.36, Math.max(...rows.map((r) => tw(r.l, 13, 600))) + 12)
    const step = nice(max)
    const lo = Math.max(0, Math.floor((min * 0.75) / step) * step)
    const X = (n) => lw + ((n - lo) / (max * 1.06 - lo)) * (w - lw - 6)
    const RH = 46
    const H = rows.length * RH + 24
    const marks = []
    for (let n = lo; n <= max * 1.06; n += step) marks.push(n)
    const years = rows.filter((r) => r.year)
    const climbs = own && years.length > 1 && years.every((r, i) => !i || r.p.p50 > years[i - 1].p.p50)
    const p = src.pay
    return {
        h: climbs ? `${m.r ? `${m.r.l} pay` : m.f ? `${short(m.f)} pay` : 'Pay'} climbs with years: ${M(years[0].p.p50)} at ${years[0].year}, ${M(years.at(-1).p.p50)} at ${years.at(-1).year}` : `The middle half of ${own ? spaced(whose(m)) : m.r && src === m.fe ? `${low(short(m.f))} ` : ''}jobs pays ${M(p.p25)} to ${M(p.p75)} a year`,
        s: `${own ? '' : `Too few ${whose(m)} jobs state pay here, so this is ${src === m.fe ? `all of ${low(short(m.f))}` : 'all professions'}. `}Bars hold the middle half of stated pay, the line is the median. ${nf(p.n)} of ${nf(src.o)} jobs state pay.`,
        x: own ? null : x,
        t: { head: ['Group', 'Lower', 'Median', 'Upper', 'Jobs'], rows: rows.map((r) => [r.l, M(r.p.p25), M(r.p.p50), M(r.p.p75), nf(r.p.n)]) },
        b: (
            <Svg w={w} h={H} label="Pay ranges">
                {marks.map((n) => <g key={n}><Line a={X(n)} b={0} c={X(n)} d={H - 22} className="gr" /><Text x={X(n)} y={H - 6} end={X(n) > w - 22} mid={n !== lo && X(n) <= w - 22} className="ax">{n ? M(n) : '0'}</Text></g>)}
                {rows.map((r, i) => {
                    const y = i * RH + 26
                    const [a, mid, z] = [X(r.p.p25), X(r.p.p50), X(r.p.p75)]
                    return <Mark key={r.k} k={r.k} label={`${r.l}: ${M(r.p.p25)} to ${M(r.p.p75)}, median ${M(r.p.p50)}, from ${nf(r.p.n)} jobs`}><Hit x={0} y={y - 24} w={w} h={RH} /><Text x={0} y={y + 5} className={i ? 'm' : 'b'}>{cut(r.l, lw - 6)}</Text><Rect x={a} y={y - 7} w={z - a} h={14} rx="4" className={r.dim ? 'dim2' : 'wash'} /><Rect x={mid - 1.5} y={y - 10} w={3} h={20} className={r.dim ? 'lo' : 'hi'} /><Text x={mid} y={y - 13} mid className="b">{M(r.p.p50)}</Text></Mark>
                })}
            </Svg>
        ),
    }
}

// ── 3 companies: a staircase, each step starts where the last ended
const NUMBER = ['', 'One company', 'Two companies', 'Three companies', 'Four companies', 'Five companies']
function companiesFigure(w, m) {
    const { e } = m
    const b = e.companies.slice(0, 5)
    if (!b.length) return null
    const top = b.reduce((a, c) => a + c.n, 0)
    const rest = e.o - top
    const others = e.c === null ? 0 : e.c - b.length
    const rows = b.map((c) => ({ l: c.name, n: c.n, k: `co:${c.slug || c.name}` }))
    if (rest > 0) rows.push({ l: others > 0 ? `${nf(others)} other ${others === 1 ? 'company' : 'companies'}` : 'Other companies', n: rest, rest: true })
    const RH = 34
    const H = rows.length * RH + 22
    const X = (n) => (n / e.o) * w
    let at = 0
    const steps = rows.map((r, i) => {
        const x = X(at)
        at += r.n
        const wide = Math.max(2, X(r.n) - 1)
        const part = pct(r.n, e.o)
        const name = cut(r.l, w - tw(part, 13, 600) - 14)
        const len = tw(`${name}  ${part}`, 13, 600) + 4
        const inside = wide > len + 12
        const [tx, end] = inside ? [x + 8, false] : x + wide + 8 + len < w ? [x + wide + 7, false] : x - 7 > len ? [x - 7, true] : [w, true]
        const y = i * RH
        const body = (
            <>
                <Hit x={0} y={y} w={w} h={RH} />
                {i > 0 && <Line a={x} b={y - RH + 27} c={x} d={y + 5} className="gr2" />}
                <Rect x={x} y={y + 5} w={wide} h={22} rx="3" className={r.rest ? 'dim2' : i ? 'lo2' : 'hi'} />
                <Text x={tx} y={y + 21} end={end} className={inside ? (i || r.rest ? 'b' : 'b inv') : 'b halo'}>{name}<tspan dx="6" className={inside && !i ? undefined : 'n'}>{part}</tspan></Text>
            </>
        )
        return r.rest ? <g key="rest">{body}</g> : <Mark key={r.k} k={r.k} label={`${r.l}, ${many(r.n, 'job')}, ${part}`}>{body}</Mark>
    })
    const held = top / e.o
    const who = spaced(whose(m))
    return {
        h: b.length < 2 && !rest ? `All of these jobs are at ${b[0].name}` : held > 0.4 ? `${NUMBER[b.length]} ${b.length > 1 ? 'hold' : 'holds'} ${held > 0.47 && held < 0.53 ? 'half' : pct(held)} of ${who || 'the '}jobs.${b.length > 1 ? ` ${b[0].name} alone has ${pct(b[0].n, e.o)}` : ''}` : `Hiring is spread out: the top ${b.length} hold only ${pct(held)}`,
        s: 'Each step starts where the last one ends, so the stair shows how fast jobs add up.',
        t: { head: ['Company', 'Open jobs', 'Share'], rows: e.companies.slice(0, 12).map((c) => [c.name, nf(c.n), pct(c.n, e.o)]) },
        b: (
            <Svg w={w} h={H} label="Share of open jobs by company">
                {[0, 0.25, 0.5, 0.75, 1].map((q) => <g key={q}><Line a={X(e.o * q)} b={0} c={X(e.o * q)} d={H - 20} className={q === 0.5 ? 'ref' : 'gr'} /><Text x={X(e.o * q)} y={H - 5} mid={q > 0 && q < 1} end={q === 1} className="ax">{q === 0.5 ? 'half' : `${q * 100}%`}</Text></g>)}
                {steps}
            </Svg>
        ),
    }
}

// ── 4 cities: true positions, circle area is jobs
function citiesFigure(w, m) {
    const { e } = m
    const all = cities(e.cities, m.c)
    if (!all.length) return null
    const off = all.filter((c) => !GEO[c.k])
    const [s, n, a, z] = BOX[m.c]
    const k = Math.cos((((s + n) / 2) * Math.PI) / 180)
    const [wide, tall] = [(z - a) * k, n - s]
    const H = Math.min((w * tall) / wide, w < NARROW ? 330 : 390)
    const sc = Math.min(w / wide, H / tall)
    const ox = (w - wide * sc) / 2
    const first = all[0]
    const lead = first.n / e.o
    const mr = Math.min(40, w * 0.095) * Math.min(1, Math.max(0.4, Math.sqrt(lead / 0.12)))
    const pts = all.filter((c) => GEO[c.k]).map((c) => ({ ...c, x: ox + (GEO[c.k][1] - a) * k * sc, y: (n - GEO[c.k][0]) * sc, r: Math.max(3, Math.sqrt(c.n / first.n) * mr) }))
    const box = pts.map((p) => [p.x - p.r * 0.8, p.y - p.r * 0.8, p.x + p.r * 0.8, p.y + p.r * 0.8])
    const taken = []
    const marks = pts.map((p, j) => {
        const name = p.k.replace(' am Main', '').replace('New York City', 'New York')
        const part = pct(p.n, e.o)
        const half = tw(name, 13, 600) / 2
        if (p.r > half + 3 && p.r > 19 && !pts.some((q) => q !== p && q.r <= p.r && Math.hypot(q.x - p.x, q.y - p.y) < q.r + half)) return { p, name, part, inside: true }
        const len = tw(`${name} ${part}`, 13, 600) + 6
        const d = p.r * 0.7
        const spots = [[p.x + p.r + 5, p.y + 4, 's'], [p.x - p.r - 5, p.y + 4, 'e'], [p.x, p.y - p.r - 6, 'm'], [p.x, p.y + p.r + 14, 'm'], [p.x + d + 4, p.y - d - 3, 's'], [p.x + d + 4, p.y + d + 11, 's'], [p.x - d - 4, p.y - d - 3, 'e'], [p.x - d - 4, p.y + d + 11, 'e']]
        // the two cities of the headline may have their name a little further away
        if (j < 2) { const end = Math.min(w, p.x + len / 2); spots.push([end, p.y - p.r - 20, 'e'], [end, p.y + p.r + 28, 'e']) }
        for (const [lx, ly, an] of spots) {
            const l = an === 's' ? lx : an === 'e' ? lx - len : lx - len / 2
            const b = [l, ly - 11, l + len, ly + 3]
            if (b[0] < 0 || b[2] > w || b[1] < 0 || b[3] > H || [...box.filter((_, i) => i !== j), ...taken].some((q) => clash(b, q))) continue
            taken.push(b)
            return { p, name, part, at: [lx, ly, an] }
        }
        off.push(p)
        return { p }
    })
    const who = spaced(whose(m))
    return {
        h: lead >= 0.2 ? `${pct(lead)} of ${who}jobs are in ${first.k}${all[1] ? `, ${pct(all[1].n, e.o)} in ${all[1].k}` : ''}` : `${first.k} leads with ${pct(lead)} of ${who}jobs${all[1] ? `, then ${all[1].k}` : ''}`,
        s: `Circle size is open jobs, placed where the city is.${all.some((c) => c.k === 'Delhi region') ? ' Delhi region includes Noida and Gurugram.' : ''}${off.length ? ` Not named here: ${listed(off.sort((p, q) => q.n - p.n).slice(0, 4).map((c) => `${c.k} ${nf(c.n)}`))}.` : ''}`,
        t: { head: ['City', 'Open jobs', 'Share'], rows: all.map((c) => [c.k, nf(c.n), pct(c.n, e.o)]) },
        b: pts.length ? (
            <Svg w={w} h={fx(H)} label="Cities by open jobs" className="nm-map">
                {marks.map(({ p, name, part, inside, at }) => {
                    const hi = p.k === first.k
                    return (
                        <Mark key={p.k} k={`city:${p.k}`} label={`${p.k}, ${many(p.n, 'open job')}, ${pct(p.n, e.o)}`}>
                            <circle cx={fx(p.x)} cy={fx(p.y)} r={fx(Math.max(16, p.r))} className="hit" /><circle cx={fx(p.x)} cy={fx(p.y)} r={fx(p.r)} className={`${hi ? 'hi' : 'lo2'} ring`} />
                            {inside && <><Text x={p.x} y={p.y - 1} mid className={hi ? 'b inv' : 'b'}>{name}</Text><Text x={p.x} y={p.y + 15} mid className={hi ? 'b inv' : 'b'}>{part}</Text></>}
                            {at && <Text x={at[0]} y={at[1]} end={at[2] === 'e'} mid={at[2] === 'm'} className="m halo">{name}<tspan dx="4" className="n">{part}</tspan></Text>}
                        </Mark>
                    )
                })}
            </Svg>
        ) : null,
    }
}

// ── 5 what the texts ask for: years as columns, skills as bars, a thin mark for all professions
export const AI = 'Mentions AI'
function askFigure(w, m) {
    const { e } = m
    const { all } = m.v
    const two = w >= 560
    const cw = two ? (w - 40) * 0.42 : w
    const sw = two ? (w - 40) * 0.58 : w
    const xs = e.exp?.n >= MIN_SAMPLE ? e.exp : null
    if (!xs && !e.skills && !e.ai) return null
    const heads = []
    const t = { head: ['Asked for', 'Jobs', 'Share'], rows: [] }
    let years = <div><h3>Years asked for</h3><p className="nm-sub">{e.exp?.n ? `Only ${nf(e.exp.n)} of these ${nf(e.o)} jobs state years` : `None of these ${nf(e.o)} jobs state years`}, too few to chart.</p></div>
    if (xs) {
        const base = m.f && all.exp ? all.exp.bands.map((n) => n / all.exp.n) : null
        const max = Math.max(...xs.bands)
        const mi = xs.bands.indexOf(max)
        const g = cw / 4
        const bw = Math.min(56, g - 10)
        const H = 172
        const top = Math.max(max / xs.n, ...(base || [0]))
        const Y = (q) => H - 24 - (q / top) * (H - 50)
        heads.push(max / xs.n > 0.5 ? `Most ask for ${YEARS[mi][1]} years` : `${YEARS[mi][1]} years is the most common ask`)
        t.rows.push(...xs.bands.map((n, i) => [`${YEARS[i][1]} years`, nf(n), pct(n, xs.n)]))
        years = (
            <div>
                <h3>Years asked for</h3><p className="nm-sub num">{nf(xs.n)} of {nf(e.o)} jobs say</p>
                <Svg w={fx(cw)} h={H} label="Years of experience asked for">
                    {xs.bands.map((n, i) => {
                        const q = n / xs.n
                        const x = fx(i * g + (g - bw) / 2)
                        const over = base && base[i] > q && Y(q) - Y(base[i]) < 18 ? Y(base[i]) : Y(q)
                        return <Mark key={i} k={`exp:${i}`} label={`${YEARS[i][1]} years, ${pct(q)}`}><Hit x={i * g} y={0} w={g} h={H} /><path d={`M${x} ${H - 24}V${fx(Math.min(H - 26, Y(q) + 4))}q0-4 4-4h${fx(bw - 8)}q4 0 4 4V${H - 24}z`} className={i === mi ? 'hi' : 'lo2'} />{base && <Line a={x - 4} b={Y(base[i])} c={x + bw + 4} d={Y(base[i])} className="tick" />}<Text x={x + bw / 2} y={over - 6} mid className="b">{pct(q)}</Text><Text x={x + bw / 2} y={H - 7} mid className="m">{i === 3 ? '10+' : YEARS[i][1]}</Text></Mark>
                    })}
                    <Line a={0} b={H - 24} c={cw} d={H - 24} className="base" />
                </Svg>
            </div>
        )
    }
    let skills = <div><h3>Skills named</h3><p className="nm-sub">Too few job texts could be read to say.</p></div>
    const sk = e.skills
    const best = sk && sk.top[0].n / sk.n
    const aiAll = all.ai && all.ai.yes / all.ai.n
    if (sk && best < 0.05) skills = <div><h3>Skills named</h3><p className="nm-sub">The skill list we match against leans to tech, so it says little here. Its top match, {sk.top[0].k}, is in {pct(best)} of {nf(sk.n)} job texts.</p>{e.ai && m.f && aiAll !== null && <p className="nm-sub">{pct(e.ai.yes, e.ai.n)} of texts mention AI, against {pct(aiAll)} across all jobs.</p>}</div>
    else if (sk) {
        const base = new Map((all.skills?.top || []).map((x) => [x.k, x.n / all.skills.n]))
        const rows = sk.top.slice(0, 6).map((x) => ({ k: x.k, n: x.n, q: x.n / sk.n, all: base.get(x.k) }))
        heads.push(`${rows[0].k} ${rows[1] ? `and ${rows[1].k} are` : 'is'} named most`)
        if (e.ai?.yes) rows.push({ k: AI, n: e.ai.yes, q: e.ai.yes / e.ai.n, all: aiAll || undefined, ai: true })
        const max = Math.max(...rows.map((r) => r.q), ...(m.f ? rows.map((r) => r.all || 0) : []))
        const lw = Math.min(sw * 0.42, Math.max(...rows.map((r) => tw(r.k, 13, 600))) + 12)
        const RH = 27
        const X = (q) => lw + (q / max) * (sw - lw - 52)
        t.rows.push(...rows.map((r) => [r.k, nf(r.n), pct(r.q)]))
        skills = (
            <div>
                <h3>Skills named</h3><p className="nm-sub num">Share of {nf(sk.n)} job texts we could read</p>
                <Svg w={fx(sw)} h={rows.length * RH + 8} label="Skills named in job texts">
                    {rows.map((r, i) => {
                        const y = i * RH + (r.ai ? 8 : 0)
                        const q = m.f ? r.all : undefined
                        const end = q && q > r.q && X(q) - X(r.q) < 44 ? X(q) : X(r.q)
                        return <Mark key={r.k} k={`skill:${r.k}`} label={`${r.k}, ${pct(r.q)} of job texts`}><Hit x={0} y={y} w={sw} h={RH} /><Text x={0} y={y + 18} className={r.ai ? 'b' : 'm'}>{cut(r.k, lw - 8)}</Text><Rect x={lw} y={y + 7} w={X(r.q) - lw} h={13} rx="3" className={r.ai ? 'hi' : 'lo2'} />{q && <Line a={X(q)} b={y + 3} c={X(q)} d={y + 24} className="tick" />}<Text x={end + 7} y={y + 18} className="b">{pct(r.q)}</Text></Mark>
                    })}
                </Svg>
            </div>
        )
    }
    return {
        h: heads.length ? heads.join('. ') : 'Too few jobs spell out what they want', s: m.f && heads.length ? 'The thin line is the figure for all professions.' : '', t: t.rows.length ? t : null,
        b: <div className="nm-two" style={two ? { gridTemplateColumns: `${fx(cw)}px ${fx(sw)}px` } : undefined}>{years}{skills}</div>,
    }
}

// ── 6 weeks: change inside each unbroken run; the runs are never joined
/** [{ k, l, p: points }], the page's own line first. main = false when it has no weekly count and all jobs stand in. */
export function weekLines(m) {
    const { v } = m
    const of = (open) => (open ? history(v.past.map((x, i) => ({ ...x, open: open[i] }))) : null)
    const good = (l) => l.p && change(l.p)
    const field = { k: `field:${m.f}`, l: m.f ? short(m.f) : '', p: v.past.length ? of(v.sums.get(m.f)) : m.r ? null : m.weekly }
    const role = (r) => ({ k: r.k, l: r.l, p: v.open.has(r.k) ? roleHistory(v.past, v.open.get(r.k)) : m.r?.k === r.k ? m.weekly : null })
    const all = { k: '*', l: 'All jobs', p: v.weeks }
    const list = (m.r ? [role(m.r), field, all] : m.f ? [field, ...v.roles.filter((r) => r.f === m.f).map(role).filter(good).slice(0, 2)] : [all]).filter(good)
    return { list, main: !!list.length && (!m.f || list[0].k === (m.r ? m.r.k : field.k)), all }
}
function weeksFigure(w, m) {
    let { list, main, all } = weekLines(m)
    if (!list.length && change(all.p)) list = [all]
    if (!list.length) return null
    const dates = list[0].p.map((p) => p.d)
    const at = (d) => Date.parse(`${d}T00:00:00Z`)
    const [d0, d1] = [at(dates[0]), at(dates.at(-1))]
    const vals = list.flatMap((s) => s.p.map((p) => p.v)).filter((x) => x !== null)
    const step = Math.max(0.02, nicePct(Math.max(...vals.map(Math.abs), 0.01)))
    const hi = Math.max(step * 0.5, Math.max(...vals) * 1.15)
    const lo = Math.min(-step * 0.5, Math.min(...vals) * 1.15)
    const H = 236
    const B = 26
    const L = 40
    const wrapped = (s) => wrap(s, 13, w * 0.34) || [cut(s, w * 0.34)]
    const Rt = Math.min(w * 0.36, Math.max(44, ...list.flatMap((s) => wrapped(s.l).map((x) => tw(x, 13, 600)))) + 14)
    const X = (d) => L + ((at(d) - d0) / (d1 - d0)) * (w - L - Rt)
    const Y = (n) => 12 + ((hi - n) / (hi - lo)) * (H - B - 24)
    const grid = []
    for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + 1e-9; i++) grid.push(i * step)
    const starts = list[0].p.filter((p, i, a) => !i || a[i - 1].run !== p.run).map((p) => p.d)
    const days = [...new Set([...starts, dates.at(-1)])].reduce((a, d) => (a.length && X(d) - X(a.at(-1)) < 52 ? (d === dates.at(-1) ? [...a.slice(0, -1), d] : a) : [...a, d]), [])
    const ends = list.map((s, i) => ({ s, i, y: Y(s.p.at(-1).v), lines: wrapped(s.l) })).sort((a, b) => a.y - b.y)
    let low0 = 0
    for (const e of ends) { e.at = Math.max(e.y - 8, low0); low0 = e.at + e.lines.length * 14 + 16 }
    const over = low0 - (H - B + 6)
    if (over > 0) for (const e of ends) e.at = Math.max(8, e.at - over)
    const first = list[0]
    const c = change(first.p)
    const path = (pts) => { const out = []; for (const p of pts) { const go = p.v !== null; const prev = out.at(-1); if (go) out.push({ run: p.run, s: `${prev && prev.run === p.run && prev.on ? 'L' : 'M'}${fx(X(p.d))} ${fx(Y(p.v))}`, on: true }); else if (prev) prev.on = false } return out.map((o) => o.s).join('') }
    const runs = first.p.at(-1).run
    return {
        h: Math.abs(c.v) < 0.01 ? `${first.k === '*' ? 'Open jobs' : `${first.l} jobs`}: almost no change since ${day(c.from, true)}` : `${first.k === '*' ? 'Open jobs' : `${first.l} jobs`} ${c.v < 0 ? 'fell' : 'rose'} ${signedPct(Math.abs(c.v)).slice(1)} from ${day(c.from, true)} to ${day(c.to, true)}`,
        s: `${main ? '' : `No weekly count for ${whose(m)}, so this is ${first.k === '*' ? 'all jobs' : low(first.l)}. `}Change since the first week${runs ? ' of each run. The line breaks where a week was not counted.' : '.'}${m.v.past.length ? ' It comes from an older weekly count, so do not set it against today’s totals.' : ' Only companies counted in both weeks are compared.'}`,
        t: { head: ['Week of', ...list.map((s) => s.l)], rows: dates.map((d, i) => [day(d), ...list.map((s) => (!s.p[i] || s.p[i].v === null ? '' : m.v.past.length ? nf(s.p[i].o) : signedPct(s.p[i].v) || '0%'))]) },
        b: (
            <Svg w={w} h={H} label="Weekly change in open jobs">
                {grid.map((n) => <g key={n}><Line a={L} b={Y(n)} c={w - Rt} d={Y(n)} className={Math.abs(n) < 1e-6 ? 'base' : 'gr'} /><Text x={L - 6} y={Y(n) + 4} end className="ax">{tick(n)}</Text></g>)}
                {days.map((d, i) => <Text key={d} x={X(d)} y={H - 6} mid={i > 0} className="ax">{day(d)}</Text>)}
                {[...list].reverse().map((s) => (
                    <g key={s.k}>
                        <path d={path(s.p)} className={s === first ? 'hl' : 'll'} />
                        {s.p.map((p, i) => p.v !== null && <Mark key={p.d} k={`week:${s.k}@${p.d}`} label={`${s.l}, week of ${day(p.d)}, ${m.v.past.length ? `${nf(p.o)} open` : signedPct(p.v) || 'no change'}`}><circle cx={fx(X(p.d))} cy={fx(Y(p.v))} r="13" className="hit" /><circle cx={fx(X(p.d))} cy={fx(Y(p.v))} r={i === s.p.length - 1 ? 5 : 3.5} className={`${s === first ? 'hi' : 'lo'} ring`} /></Mark>)}
                    </g>
                ))}
                {ends.map((e) => <g key={e.s.k}>{e.lines.map((x, i) => <Text key={x} x={w - Rt + 12} y={e.at + 12 + i * 14} className={e.i ? 'm' : 'b'}>{x}</Text>)}<Text x={w - Rt + 12} y={e.at + 12 + e.lines.length * 14} className="n">{signedPct(e.s.p.at(-1).v)}</Text></g>)}
            </Svg>
        ),
    }
}

export const FIGURES = { roles: rolesFigure, pay: payFigure, co: companiesFigure, city: citiesFigure, ask: askFigure, weeks: weeksFigure }

// ── two professions: back to back bars, one spine
export function versus(w, { a, z, A, Z, v }) {
    const mid = w < 560 ? 112 : 170
    const side = (w - mid) / 2
    const rows = []
    const add = (sec, l, x, y, say, max) => rows.push({ sec, l, x, y, say, max: max || Math.max(x || 0, y || 0) || 1 })
    add('Size', 'Open jobs', A.o, Z.o, nf)
    if (A.c !== null && Z.c !== null) add('', 'Companies', A.c, Z.c, nf)
    const fresh = A.n !== null && Z.n !== null
    if (fresh) add('', `New ${v.when}`, A.n / A.o, Z.n / Z.o, (n) => pct(n))
    if (A.top5 !== null && Z.top5 !== null) add('', 'At top 5 firms', A.top5, Z.top5, (n) => pct(n), 1)
    const missing = []
    if (!payRare(v) && A.pay && Z.pay && A.pay.cur === Z.pay.cur) add('Pay', 'Median pay', A.pay.p50, Z.pay.p50, (n) => money(n, A.pay.cur))
    else missing.push('pay')
    if (A.exp?.n >= MIN_SAMPLE && Z.exp?.n >= MIN_SAMPLE) {
        const [p, q] = [A, Z].map((x) => x.exp.bands.map((n) => n / x.exp.n))
        YEARS.forEach(([, name], i) => add(i ? '' : 'Years asked for', `${name} years`, p[i], q[i], (n) => pct(n), Math.max(...p, ...q)))
    } else missing.push('years asked for')
    let least = []
    if (A.skills && Z.skills) {
        const by = new Map()
        ;[A, Z].forEach((x, i) => x.skills.top.forEach((s) => { const two = by.get(s.k) || [null, null]; two[i] = s.n / x.skills.n; by.set(s.k, two) }))
        const top = [...by].sort((p, q) => Math.max(...q[1]) - Math.max(...p[1])).slice(0, 7)
        const max = Math.max(...top.flatMap(([, t]) => t))
        least = [A, Z].map((x) => `under ${Math.max(1, Math.ceil((100 * Math.min(...x.skills.top.map((s) => s.n))) / x.skills.n))}%`)
        top.forEach(([k, t], i) => add(i ? '' : 'Skills named', k, t[0], t[1], (n) => pct(n), max))
    } else missing.push('skills')
    let y = 0
    const own = groupOf(a) !== groupOf(z)
    const body = rows.map((r) => {
        const head = r.sec ? (y += y ? 14 : 0, y += 24) : 0
        const top = y
        y += 27
        const q = side - 50
        const [p, s] = [((r.x || 0) / r.max) * q, ((r.y || 0) / r.max) * q]
        return <g key={r.sec + r.l}>{head > 0 && <Text x={w / 2} y={head - 8} mid className="b hd">{r.sec}</Text>}<Rect x={side - p} y={top + 5} w={p} h={16} rx="3" className="hi" /><Rect x={side + mid} y={top + 5} w={s} h={16} rx="3" className="hz" style={own ? { fill: hue(z) } : undefined} /><Text x={side - p - 6} y={top + 18} end className="b">{r.x === null ? least[0] : r.say(r.x)}</Text><Text x={side + mid + s + 6} y={top + 18} className="b">{r.y === null ? least[1] : r.say(r.y)}</Text><Text x={w / 2} y={top + 18} mid className="m">{cut(r.l, mid - 10)}</Text></g>
    })
    const [big, small, times] = A.o >= Z.o ? [a, z, A.o / Z.o] : [z, a, Z.o / A.o]
    const [fa, fz] = [A.n / A.o, Z.n / Z.o]
    return {
        h: `${short(big)} has ${times < 1.15 ? 'about as many jobs as' : `${times.toFixed(times < 10 ? 1 : 0).replace('.0', '')} times the jobs of`} ${low(short(small))}.${!fresh ? '' : Math.abs(fa - fz) < 0.03 ? ' Both are about as fresh' : ` ${short(fa > fz ? a : z)} is fresher`}`.replace(/\.$/, ''),
        names: [short(a), short(z)], second: own ? hue(z) : undefined, note: missing.length ? `Left out because too few of these jobs state it: ${listed(missing)}.` : '',
        b: <Svg w={w} h={y + 6} label={`${short(a)} against ${short(z)}`}>{body}</Svg>,
    }
}
