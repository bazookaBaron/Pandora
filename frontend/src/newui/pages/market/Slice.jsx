// What is behind one mark of a chart. A call-out beside the mark on wide screens, a strip above the bottom bar on phones.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon, Layer } from '../../kit'
import { groupOf } from '../../nav.js'
import { AI, payRows, weekLines, whose } from './figures.jsx'
import { cities, cityCode } from './geo.js'
import { PLACE, YEARS, day, low, many, money, nf, nth, pct, short, signedPct, slugOf } from './model.js'

const Strip = ({ of, on, children }) => {
    const max = Math.max(...of, 1)
    return <><div className="nm-strip" aria-hidden="true">{of.map((n, i) => <i key={i} className={i === on ? 'on' : undefined} style={{ height: `${Math.max(4, (n / max) * 100)}%` }} />)}</div><p className="nm-cap">{children}</p></>
}
const Range = ({ p, on, max }) => <div className="nm-rg" aria-hidden="true"><i className={on ? 'on' : undefined} style={{ left: `${(p.p25 / max) * 100}%`, width: `${((p.p75 - p.p25) / max) * 100}%` }} /><b style={{ left: `${(p.p50 / max) * 100}%` }} /></div>
/** Link to the jobs list with the same filters. */
export function jobsLink(m, more = {}) {
    const q = new URLSearchParams({ country: m.c })
    const put = { field: m.r ? null : m.f, role: m.r?.k, ...more }
    for (const [k, x] of Object.entries(put)) if (x) q.set(k, x)
    return `/jobs?${q}`.replaceAll('%2C', ',')
}
const sentence = (a) => a.filter(Boolean).join(' ')

/** key of a mark -> { t title, b number, u its unit, l sentence, m picture, f profession to compare or open, to } */
export function facts(key, m) {
    const at = key.indexOf(':')
    const [type, id] = [key.slice(0, at), key.slice(at + 1)]
    const { v, e } = m
    const all = v.all
    const who = whose(m) ? `${whose(m)} ` : ''
    if (type === 'field') {
        const i = v.fields.findIndex((f) => f.k === id)
        if (i < 0) return null
        const x = { ...v.fields[i], ...(m.f === id && m.fe ? { n: m.fe.n, c: m.fe.c } : {}) }
        return { t: x.l, b: nf(x.o), u: x.o === 1 ? 'open job' : 'open jobs', l: sentence([x.n !== null && `${nf(x.n)} new ${v.when}, ${pct(x.n, x.o)} of them.`, x.c !== null && `At ${many(x.c, 'company', 'companies')}.`]), m: <Strip of={v.fields.map((f) => f.o)} on={i}>{nth(i + 1)} of {v.fields.length} professions in {PLACE[m.c]}</Strip>, f: id, to: jobsLink(m, { field: id, role: null }) }
    }
    if (type === 'role') {
        const r = v.roles.find((x) => x.k === id)
        if (!r) return null
        const list = v.roles.filter((x) => x.f === r.f)
        const i = list.indexOf(r)
        const x = { ...r, ...(m.r?.k === id && e ? { n: e.n, c: e.c } : {}) }
        return { t: r.l, b: nf(r.o), u: r.o === 1 ? 'open job' : 'open jobs', l: sentence([x.n !== null && `${nf(x.n)} new ${v.when}.`, x.c !== null && `At ${many(x.c, 'company', 'companies')}.`, r.pay && `Median pay ${r.pay} a year.`]), m: <Strip of={list.slice(0, Math.max(24, i + 1)).map((y) => y.o)} on={i}>{nth(i + 1)} of {list.length} roles in {low(short(r.f))}</Strip>, role: m.r?.k === id ? null : id, field: m.f && !m.r ? null : r.f, to: jobsLink(m, { field: null, role: id }) }
    }
    if (!e) return null
    if (type === 'co') {
        const i = e.companies.findIndex((c) => (c.slug || c.name) === id)
        const c = e.companies[i]
        return c ? { t: c.name, b: nf(c.n), u: c.n === 1 ? 'open job' : 'open jobs', l: `${pct(c.n, e.o)} of all ${who}jobs in ${PLACE[m.c]}.`, m: <Strip of={e.companies.map((x) => x.n)} on={i}>{i ? `${nth(i + 1)} largest` : 'The largest'}{e.c ? ` of ${many(e.c, 'company', 'companies')}` : ''}, {e.companies.length} drawn</Strip>, to: jobsLink(m, { company: c.slug }) } : null
    }
    if (type === 'city') {
        const list = cities(e.cities, m.c)
        const i = list.findIndex((c) => c.k === id)
        const c = list[i]
        if (!c) return null
        const codes = c.of.map((n) => { const cc = cityCode(n, m.c); return cc && slugOf(`${n} ${cc}`) })
        return { t: id, b: nf(c.n), u: c.n === 1 ? 'open job' : 'open jobs', l: `${pct(c.n, e.o)} of all ${who}jobs in ${PLACE[m.c]}.`, m: <Strip of={list.map((x) => x.n)} on={i}>{i ? `${nth(i + 1)} largest city` : 'The largest city'}, {list.length} drawn</Strip>, to: jobsLink(m, codes.every(Boolean) ? { city: codes.join(',') } : { q: id }) }
    }
    const jobs = { to: jobsLink(m), go: m.f ? `See ${whose(m)} jobs` : 'See open jobs' }
    if (type === 'exp' && e.exp) {
        const n = e.exp.bands[+id]
        return { t: `${YEARS[+id][1]} years`, b: pct(n, e.exp.n), u: 'of jobs that say', l: sentence([`${many(n, 'job')}.`, m.f && all.exp && `Across all professions it is ${pct(all.exp.bands[+id], all.exp.n)}.`]), m: <Strip of={e.exp.bands} on={+id}>From 0 to 2 years up to 10 or more</Strip>, ...jobs }
    }
    if (type === 'skill') {
        const ai = id === AI
        const i = ai ? 0 : e.skills?.top.findIndex((x) => x.k === id) ?? -1
        if (i < 0 || (ai && !e.ai)) return null
        const [n, of] = ai ? [e.ai.yes, e.ai.n] : [e.skills.top[i].n, e.skills.n]
        const same = ai ? all.ai && all.ai.yes / all.ai.n : all.skills?.top.find((x) => x.k === id)?.n / all.skills?.n
        return { t: ai ? 'AI in the job text' : id, b: pct(n, of), u: 'of job texts', l: sentence([`${nf(n)} of ${nf(of)} we could read.`, m.f && same > 0 && `All professions: ${pct(same)}.`]), m: ai ? <Strip of={[n, of - n]} on={0}>Mention AI, then do not</Strip> : <Strip of={e.skills.top.map((x) => x.n)} on={i}>{i ? `${nth(i + 1)} most named skill` : 'The most named skill'}</Strip>, ...jobs }
    }
    if (type === 'pay') {
        if (id === 'none') return { t: `Jobs in ${PLACE[m.c]} that state pay`, b: nf(all.payN), u: `of ${nf(all.o)}`, l: 'Ask about pay early: the job page will rarely tell you.', m: null }
        const { rows } = payRows(m)
        const r = rows.find((x) => x.k === key)
        if (!r) return null
        const ref = all.pay && r.p !== all.pay ? all.pay : null
        const max = Math.max(r.p.p75, ref?.p75 || 0) * 1.05
        const M = (n) => money(n, r.p.cur)
        return { t: r.l, b: M(r.p.p50), u: 'a year, median', l: `Middle half: ${M(r.p.p25)} to ${M(r.p.p75)}. ${many(r.p.n, 'job states', 'jobs state')} it.`, m: <><Range p={r.p} on max={max} />{ref && <Range p={ref} max={max} />}<p className="nm-cap">{ref ? 'Above, this group. Below, all jobs.' : 'The bar is the middle half, the line is the median.'}</p></>, ...jobs }
    }
    if (type === 'week') {
        const [k, d] = id.split('@')
        const { list, all: total } = weekLines(m)
        const s = list.find((x) => x.k === k) || total
        const i = s.p?.findIndex((p) => p.d === d) ?? -1
        if (i < 0) return null
        const p = s.p[i]
        const first = s.p.find((x) => x.run === p.run)
        const wide = v.past.length > 0
        return { t: `${s.l}, week of ${day(d)}`, b: wide ? nf(p.o) : signedPct(p.v) || '0%', u: wide ? 'open in the weekly count' : `since the week of ${day(first.d)}`, l: !wide ? 'Only companies counted in both weeks are compared.' : p === first ? 'First week of this run.' : `${signedPct(Math.abs(p.v)).slice(1) || '0%'} ${p.v < 0 ? 'below' : 'above'} the week of ${day(first.d)}.`, m: wide ? <Strip of={s.p.map((x) => x.o || 0)} on={i}>{s.p.length} weeks, bars start at zero</Strip> : null }
    }
    return null
}

/** Beside the mark: right, left, or under it. */
function spot(el, mark) {
    const shape = mark.querySelector('circle.ring,path,rect:not(.hit),circle:not(.hit)') || mark
    const r = shape.getBoundingClientRect()
    const host = el.parentElement.getBoundingClientRect()
    const [w, h, W, H] = [el.offsetWidth, el.offsetHeight, document.documentElement.clientWidth, window.innerHeight]
    const cx = r.left + r.width / 2
    let [x, y, side] = [r.right + 14, r.top + r.height / 2 - h / 2, 'l']
    if (x + w > W - 16) { x = r.left - w - 14; side = 'r' }
    if (x < 16 || r.width > W * 0.35) { x = Math.max(16, Math.min(cx - w / 2, W - w - 16)); y = r.height > 200 ? r.top + 90 : r.bottom + 12; side = 't' }
    const want = y
    y = Math.max(108, Math.min(y, H - h - 12))
    return { side: side === 't' && y !== want ? 'n' : side, style: { left: x - host.left, top: y - host.top, '--ty': `${Math.max(16, Math.min(h - 16, r.top + r.height / 2 - y))}px`, '--tx': `${Math.max(16, Math.min(w - 16, cx - x))}px` } }
}
export default function Slice({ k, m, root, onClose, onCompare, onOpen }) {
    const f = facts(k, m)
    const body = useRef(null)
    const [at, setAt] = useState(null)
    const text = f && `${f.l}${f.b}`
    useLayoutEffect(() => {
        const place = () => {
            const mark = [...(root.current?.querySelectorAll('[data-k]') || [])].find((x) => x.dataset.k === k)
            setAt(mark && body.current && window.innerWidth >= 860 ? spot(body.current.closest('.nm-slice'), mark) : null)
        }
        place()
        const t = requestAnimationFrame(place) // once the page has settled: a new address scrolls to the top
        window.addEventListener('resize', place)
        return () => { cancelAnimationFrame(t); window.removeEventListener('resize', place) }
    }, [k, text, root])
    const close = useRef(onClose)
    useEffect(() => { close.current = onClose })
    const none = !f
    useEffect(() => {
        if (none) { close.current(); return undefined }
        const out = (e) => { if (!e.target.closest('.nm-slice,[data-k]')) close.current() }
        document.addEventListener('pointerdown', out)
        return () => document.removeEventListener('pointerdown', out)
    }, [none])
    if (none) return null
    const g = k.startsWith('field:') ? groupOf(k.slice(6)) : m.f ? groupOf(m.f) : null
    return (
        <Layer label={f.t} className={`nm-slice is-${at?.side || 'n'}`} scrim={false} onClose={onClose} style={{ ...at?.style, ...(g ? { '--hl': `var(--g-${g})` } : {}) }}>
            <button type="button" className="nm-x" data-close="" aria-label="Close"><Icon name="x" /></button>
            <div ref={body}><h2>{f.t}</h2><p className="nm-sn"><b className="num">{f.b}</b> {f.u}</p>{f.l && <p className="nm-sl">{f.l}</p>}</div>
            {f.m && <div className="nm-sm">{f.m}</div>}
            {(f.to || f.f || f.role) && (
                <div className="nm-ac">
                    {f.to && <Link className="nui-btn" to={f.to}>{f.go || 'See these jobs'}</Link>}
                    {f.f && <button type="button" className="nm-lk" onClick={() => onCompare(f.f)}>Compare</button>}
                    {f.role && <button type="button" className="nm-lk" onClick={() => onOpen(f.role)}>Show its charts</button>}
                </div>
            )}
        </Layer>
    )
}
