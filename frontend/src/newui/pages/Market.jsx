// The job market: one picture of every profession, then charts that follow what is picked. The address holds the whole state:
// /market, /market/field:software, /market/data-analyst, with ?c=IN|US|EU and ?vs=<profession> for a comparison.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { isRoleKey, rolePath } from '../../../lib/marketMath.js'
import { useOnboarding } from '../../lib/allRoles'
import { MARKET_ENABLED } from '../../lib/marketFlag'
import { lastView, rememberView, useMarketOverview, useMarketRole } from '../../lib/useMarket'
import { Page, Sk, State, groupOf, toast } from '../kit'
import { Cur, useBox } from './market/draw.jsx'
import { FIGURES, versus, whose } from './market/figures.jsx'
import { GROUP, PLACE, TAB, are, coverage, day, entity, history, hue, listed, low, makeUp, many, nf, nth, pct, short, startCountry, view } from './market/model.js'
import Picture from './market/Picture.jsx'
import { Search } from './market/Search.jsx'
import Slice, { jobsLink } from './market/Slice.jsx'
import './Market.css'

const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone } catch { return '' } }
const wideNow = () => window.matchMedia('(min-width: 860px)').matches

// The app builds the page anew for every address (its error boundary is keyed by it), so what must be open there is handed over here.
let hand = null

export default function Market() {
    if (!MARKET_ENABLED) return <Off />
    return <Body />
}
const Off = () => <Page name="market" title="Job market"><State title="Market is not available yet" /></Page>

function useAnswer(key, country) {
    const q = useMarketRole(key || '', key ? country : null)
    return { ...q, e: q.data?.found ? entity(q.data.role) : null }
}

function Body() {
    const { role: key = null } = useParams()
    const [params] = useSearchParams()
    const navigate = useNavigate()
    const asked = params.get('c')
    const last = useMemo(lastView, [])
    const account = useOnboarding()
    const c = startCountry({ asked, last: last?.country, own: account.data?.row?.country, zone: zone() })
    const known = !!(TAB[asked] || last) || !account.isLoading // a new visitor's country comes from the account
    const bad = key !== null && !isRoleKey(key)
    const roleKey = key && !bad && !key.startsWith('field:') ? key : null

    const over = useMarketOverview(known ? c : null, 'all')
    const v = useMemo(() => view(over.data), [over.data])
    const mine = useAnswer(bad ? null : key, known ? c : null)
    const inList = roleKey && v?.roles.find((r) => r.k === roleKey)
    const f = key && !roleKey ? key.slice(6) : roleKey ? inList?.f || mine.data?.role?.field || mine.data?.field?.role?.slice(6) || null : null
    const field = useAnswer(roleKey && f ? `field:${f}` : null, known ? c : null)
    const second = params.get('vs')
    const vs = f && !roleKey && second && second !== f && v?.fields.some((x) => x.k === second) ? second : null
    const other = useAnswer(vs ? `field:${vs}` : null, c)
    useEffect(() => { if (v && v.country === c) rememberView({ country: c, scope: 'all' }) }, [v, c])

    const root = useRef(null)
    const search = useRef(null)
    const where = `${key || ''}|${vs || ''}|${c}`
    const [picking, setPicking] = useState(hand?.pick === key && !!key)
    const [cur, setCur] = useState(hand) // { k, at }: gone as soon as the address shows something else
    const open = cur?.at === where ? cur.k : ''
    useEffect(() => { hand = null }, [])
    /** Go to another state; what is not named stays. */
    const go = (to) => {
        const s = { key, vs: 'key' in to ? null : vs, c, ...to }
        const q = new URLSearchParams({ c: s.c })
        if (s.vs) q.set('vs', s.vs)
        setPicking(false); setCur(null)
        navigate(`${s.key ? rolePath('/market', s.key) : '/market'}?${q}`)
    }
    const mark = (k) => setCur(k === open ? null : { k, at: where })
    const href = (k) => `${rolePath('/market', k)}?c=${c}`

    const label = roleKey ? inList?.l || mine.data?.role?.label || mine.data?.label : f ? v?.fields.find((x) => x.k === f)?.l || mine.data?.role?.label || mine.data?.label : ''
    const title = key ? (label ? `${label} Jobs: Demand, Pay and Skills` : 'Job market') : 'Job Market Trends: Open Jobs, Pay and Skills'
    if (over.error?.status === 404 && over.error.code === 'not_enabled') return <Off />
    const old = !!v && v.country !== c // another country while this one loads
    const gone = key && (bad || mine.error?.status === 404 || mine.error?.status === 400)
    const missing = key && !old && mine.data?.ready && mine.data.found === false && !inList
    const e = key ? mine.e : v?.all
    const m = v && !old ? {
        v, f, e, c, go, r: roleKey ? { k: roleKey, l: label || '', f, o: e?.o ?? inList?.o ?? 0 } : null, fe: roleKey ? field.e : f ? mine.e : null,
        seen: (x) => !key || !!mine.data?.countries?.includes(x), weekly: key ? history(mine.data?.past, mine.data?.weekly) : null,
    } : null
    const shown = vs ? `${short(f)} against ${low(short(vs))}` : label || ''

    const pick = (o) => {
        if (picking) return go({ vs: o.f })
        if (o.all) return go({ key: null })
        if (o.o) toast(`No ${o.l} jobs in ${PLACE[c]} now. Showing ${PLACE[o.o]}.`)
        go({ key: o.r || `field:${o.f}`, c: o.o || c })
        window.scrollTo({ top: 0 })
    }
    const tile = (id) => {
        const k = `field:${id}`
        if (picking) return id === f ? undefined : go({ vs: id })
        if (open === k) return setCur(null)
        if (key === k && !vs) return go({ key: null })
        go({ key: k })
        hand = { k, at: `${k}||${c}` }
        setCur(hand)
    }
    const onRoot = (ev) => {
        const g = ev.target.closest('g[data-k]')
        if (!g || (ev.type === 'keydown' && ev.key !== 'Enter' && ev.key !== ' ')) return
        ev.preventDefault()
        mark(g.dataset.k)
    }

    return (
        <Page name="market" title={title} className={f ? '' : 'is-all'}>
            <div ref={root} style={f ? { '--hl': hue(f) } : undefined} onClick={onRoot} onKeyDown={onRoot}>
                <div className="nm-bar">
                    <div className="nm-in">
                        <div className="nm-c" role="group" aria-label="Country">{Object.entries(TAB).map(([k, l]) => <button key={k} type="button" aria-pressed={k === c} onClick={() => k !== c && go({ c: k })}>{l}</button>)}</div>
                        <Search ref={search} v={m ? v : null} country={c} value={picking ? '' : shown} second={picking} except={f} onPick={pick} onClear={() => go({ key: null })} />
                    </div>
                </div>
                {over.error && !v ? <State error={over.error} onRetry={over.refetch} /> : over.data && !over.data.ready ? <State title="No numbers yet">The first count is not finished.</State>
                    : gone ? <State title="We have no numbers for this job"><div><Link className="nui-btn is-line" to={`/market?c=${c}`}>All professions</Link></div></State>
                        : !m ? <Loading /> : (
                            <Cur.Provider value={open}>
                                <section className="nm-band">
                                    <div className="nm-in nm-top">
                                        <div className="nm-lead" aria-live="polite">{picking
                                            ? <><h1>Pick a second profession</h1><p>Tap a tile or search. It will be set beside {low(short(f))}.</p><button type="button" className="nm-lk" onClick={() => setPicking(false)}>Cancel</button></>
                                            : <Lead m={m} vs={vs} missing={missing} loading={!!key && !e && !missing} />}</div>
                                        <Picture fields={v.fields} on={[f, vs].filter(Boolean)} cur={open} when={v.when} href={href} onPick={tile} onRest={(ids) => search.current.open(ids)} />
                                        <Key v={v} />
                                    </div>
                                </section>
                                {missing ? <Missing m={m} data={mine.data} label={label} /> : vs ? <Two m={m} vs={vs} other={other} /> : key && mine.error ? <State error={mine.error} onRetry={mine.refetch} /> : !e ? <StoryLoading /> : <Story m={m} />}
                                <Note v={v} />
                                {open && <Slice k={open} m={m} root={root} onClose={() => setCur(null)} onCompare={(id) => { if (key !== `field:${id}` || vs) { go({ key: `field:${id}` }); hand = { pick: `field:${id}` } } else setCur(null); setPicking(true); window.scrollTo({ top: 0 }) }} onOpen={(k) => go({ key: k })} />}
                            </Cur.Provider>
                        )}
            </div>
        </Page>
    )
}

function Lead({ m, vs, missing, loading }) {
    const { v, f, r, e, c, go } = m
    const all = <button type="button" className="nm-lk" onClick={() => go({ key: null })}>All professions</button>
    const of = (x) => v.fields.find((y) => y.k === x)
    if (vs) return <><h1>{short(f)} against {low(short(vs))}</h1><p className="num">{nf(of(f)?.o || 0)} and {nf(of(vs).o)} open jobs in {PLACE[c]}.</p><button type="button" className="nm-lk" onClick={() => go({ vs: null })}>Stop comparing</button></>
    if (missing) return <><h1>{whose(m) ? `No ${whose(m)} jobs` : 'No such jobs'} open in {PLACE[c]}</h1><p>{all}</p></>
    const fresh = e?.n != null ? `${are(e.n)} new ${v.when}${e.c ? `, at ${many(e.c, 'company', 'companies')}` : ''}.` : ''
    const big = (n) => <><span className="nm-big num">{nf(n)}</span>{' '}</>
    if (r) return <><h1>{loading ? <Sk w={120} h={40} /> : big(r.o)}{r.l} {r.o === 1 ? 'job' : 'jobs'} open in {PLACE[c]}</h1><p className="num">{fresh}{f && of(f) ? ` Part of ${low(short(f))}, which has ${nf(of(f).o)}.` : ''}</p><p className="nm-do"><Link className="nm-lk" to={jobsLink(m)}>See these jobs</Link>{all}</p></>
    if (f) {
        const i = v.fields.findIndex((x) => x.k === f)
        const n = of(f)?.o ?? e?.o ?? 0
        return <><h1>{big(n)}{short(f)} {n === 1 ? 'job' : 'jobs'} open in {PLACE[c]}</h1><p className="num">{i >= 0 && `${i ? `${nth(i + 1)} largest` : 'The largest'} of ${v.fields.length} professions. `}{fresh}</p><p className="nm-do"><Link className="nm-lk" to={jobsLink(m)}>See these jobs</Link>{all}</p></>
    }
    const sums = {}
    for (const x of v.fields) sums[groupOf(x.k)] = (sums[groupOf(x.k)] || 0) + x.o
    const total = v.fields.reduce((a, x) => a + x.o, 0)
    const top = Object.entries(sums).sort((a, b) => b[1] - a[1])[0]
    const parts = makeUp(v.all)
    const note = parts ? ` ${parts}.` : top ? ` ${GROUP[top[0]]} jobs are ${pct(top[1], total)} of ${total < v.all.o * 0.9 ? 'those sorted by profession' : 'them'}.` : ''
    return <><h1>{big(v.all.o)}jobs open in {PLACE[c]}{v.week ? `, week of ${day(v.week, true)}` : ''}.{note}</h1><p className="num">{fresh}</p></>
}
function Key({ v }) {
    const strip = v.fields.some((f) => f.n !== null)
    const part = coverage(v)
    return <div className="nm-key"><p>{strip && <span className="nm-sw"><i /></span>}Tile size is open jobs.{strip ? ` The strip at its foot is new ${v.when}.` : ''}</p>{part && <p className="num">{part}</p>}{v.sample && <p>Sample data.</p>}</div>
}
function Missing({ m, data, label }) {
    const list = (data.countries || []).filter((c) => c !== m.c)
    return <State title={list.length ? `There are ${label || 'such'} jobs in ${listed(list.map((c) => PLACE[c]))}` : 'None in the other countries either'}>{list.length > 0 && <div>{list.map((c) => <button key={c} type="button" className="nui-btn is-line nm-go" onClick={() => m.go({ c })}>See {PLACE[c]}</button>)}</div>}</State>
}
function Note({ v }) {
    return <p className="nm-note">{v.week ? `Counted in the week of ${day(v.week, true)}.` : `Counted on ${day(v.run.day, true)} ${v.run.day.slice(0, 4)} from the job boards of ${nf(v.run.boards)} companies.`} Large employers that post their jobs online are over-represented, so small clinics, shops and schools are mostly missing.{v.country === 'EU' ? ' Europe includes the UK.' : ''}</p>
}

// ── the charts under the picture
function useWide() {
    const [wide, set] = useState(wideNow)
    useEffect(() => {
        const q = window.matchMedia('(min-width: 860px)')
        const on = () => set(q.matches)
        q.addEventListener('change', on)
        return () => q.removeEventListener('change', on)
    }, [])
    return wide
}
function Story({ m }) {
    const wide = useWide()
    const { e, v, f, r } = m
    if (f && e.o < 10 && !v.week) {
        const roles = r ? [] : v.roles.filter((x) => x.f === f).slice(0, 6).map((x) => `${x.l} ${nf(x.o)}`)
        return <div className="nm-story"><div className="nm-few"><h2>Only {many(e.o, 'job')} here, too few to chart</h2><p>{roles.length ? `${listed(roles)}. ` : ''}{e.companies.length ? `At ${listed(e.companies.map((c) => c.name))}.` : ''}</p>{['US', 'EU', 'IN'].filter((c) => c !== m.c && m.seen(c)).map((c) => <button key={c} type="button" className="nm-lk" onClick={() => m.go({ c })}>See {PLACE[c]}</button>)}</div></div>
    }
    const order = wide || m.c === 'IN' ? ['roles', 'city', 'co', 'pay', 'ask', 'weeks'] : ['roles', 'pay', 'city', 'co', 'ask', 'weeks']
    const list = order.filter((k) => FIGURES[k](600, m))
    return <section className="nm-story">{list.map((k, i) => <Figure key={k} id={k} m={m} className={i % 2 ? 'is-b' : i === list.length - 1 ? 'is-full' : 'is-a'} />)}</section>
}
function Figure({ id, m, className }) {
    const [ref, w] = useBox()
    const fig = w ? FIGURES[id](w, m) : null
    return (
        <figure className={`nm-fig ${className}`} ref={ref}>
            {fig && <><h2>{fig.h}</h2>{fig.s && <p className="nm-sub num">{fig.s}</p>}{fig.b}{fig.x}{fig.t && <Numbers t={fig.t} c={m.c} />}</>}
        </figure>
    )
}
const Numbers = ({ t, c }) => (
    <details className="nm-tb"><summary>Show the numbers</summary>
        <div><table><thead><tr>{t.head.map((x) => <th key={x}>{x}</th>)}</tr></thead>
            <tbody>{t.rows.map((r, i) => <tr key={`${r[0]}${i}`}>{r.map((x, j) => (j ? <td key={j}>{x}</td> : <th key={j} scope="row">{t.links ? <Link to={`${rolePath('/market', t.links[i])}?c=${c}`}>{x}</Link> : x}</th>))}</tr>)}</tbody></table></div>
    </details>
)
function Two({ m, vs, other }) {
    const [ref, w] = useBox()
    const fig = w && m.e && other.e ? versus(Math.min(860, w), { a: m.f, z: vs, A: m.e, Z: other.e, v: m.v }) : null
    return (
        <section className="nm-story is-one"><figure className="nm-fig nm-vs" ref={ref} aria-label="Comparison">
            {other.error ? <State error={other.error} onRetry={other.refetch} /> : fig ? <><h2>{fig.h}</h2><div className="nm-vh" style={fig.second ? { '--h2': fig.second } : undefined}><span>{fig.names[0]}</span><span>{fig.names[1]}</span></div>{fig.b}{fig.note && <p className="nm-sub">{fig.note}</p>}</> : <Sk h={320} />}
        </figure></section>
    )
}
const Loading = () => (
    <div aria-busy="true" aria-label="Loading">
        <section className="nm-band"><div className="nm-in nm-top"><div className="nm-lead"><Sk w={150} h={42} /><Sk w="90%" h={16} style={{ marginTop: 10 }} /></div><div className="nm-pic"><Sk h="100%" /></div><div className="nm-key" /></div></section>
        <StoryLoading />
    </div>
)
const StoryLoading = () => <div className="nm-story" aria-hidden="true">{['a', 'b'].map((k) => <div key={k} className={`nm-fig is-${k}`}><Sk w="70%" h={20} /><Sk h={300} style={{ marginTop: 14 }} /></div>)}</div>
