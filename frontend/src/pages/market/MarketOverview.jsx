import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Segmented } from '../../components/ui'
import { useMarketOverview } from '../../lib/useMarket'
import { MIN_POINTS, changeOfWeeks, count, dateLabel, movers, percent, rolePath, share, signed } from '../../../lib/marketMath.js'
import * as say from '../../../lib/marketText.js'
import { AboutData, Block, LoadError, Loading, NotReady, Numbers, PastTrend, SampleNote, Switches, Trend, useTitle, useView, windowSeries } from '../../components/market/common'
import { Bars } from '../../components/market/charts'
import RoleList from '../../components/market/RoleList'

function Movers({ title, list, base, search }) {
    return (
        <div>
            <h3>{title}</h3>
            {list.length ? <ul className="mk-rows">{list.map((r) => <li key={r.role}><Link to={`${rolePath(base, r.role)}${search}`}><span><b>{r.label}</b></span><span className="mk-num">{signed(r.change30)}</span></Link></li>)}</ul>
                : <p className="mk-note">None yet.</p>}
        </div>
    )
}

function Fields({ fields, base, search, country }) {
    const [all, setAll] = useState(false)
    const sorted = [...fields].sort((a, b) => b.open - a.open)
    return (
        <>
            <Bars caption="Open jobs by field" head={['Field', 'Open jobs']} scale={sorted[0]?.open}
                items={(all ? sorted : sorted.slice(0, 10)).map((f) => ({ key: f.role, label: f.label, value: f.open, text: count(f.open, country), to: `${rolePath(base, f.role)}${search}` }))} />
            {sorted.length > 10 && <button type="button" className="mk-btn is-line" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show top 10' : `Show all ${sorted.length} fields`}</button>}
        </>
    )
}

const TOPS = [['companies', 'Companies'], ['cities', 'Cities'], ['skills', 'Skills']]
function Tops({ stats, country }) {
    const have = TOPS.filter(([k]) => (k === 'skills' ? stats.skills?.top?.length : stats[k]?.length))
    const [tab, setTab] = useState(null)
    if (!have.length) return null
    const on = have.some(([k]) => k === tab) ? tab : have[0][0]
    const items = on === 'skills'
        ? stats.skills.top.map((s) => ({ key: s.k, label: s.k, value: s.n, text: percent(share(s.n, stats.skills.n)) || count(s.n, country) }))
        : stats[on].map((c) => ({ key: c.slug || c.k, label: c.name || c.k, value: c.n, text: count(c.n, country) }))
    return (
        <Block title="Who is hiring, where, and for what?" wide>
            <Segmented label="Show top" value={on} onChange={setTab} options={have.map(([value, label]) => ({ value, label }))} />
            <Bars caption={`Top ${on}`} head={[TOPS.find(([k]) => k === on)[1], on === 'skills' ? 'Share of adverts' : 'Open jobs']} items={items} />
        </Block>
    )
}

export default function MarketOverview({ base }) {
    const view = useView()
    const { country, search } = view
    const q = useMarketOverview(country)
    useTitle('Job market')
    const data = q.data

    let body
    if (q.isError && !data) body = q.error?.status === 404 ? <NotReady country={country} /> : <LoadError onRetry={q.refetch} />
    else if (!data || !country) body = <Loading />
    else if (!data.ready) body = <><SampleNote data={data} /><NotReady country={data.country} /></>
    else {
        const { all, run, fields, roles } = data
        const c = data.country
        const stats = all.stats || {}
        const series = windowSeries(data, view.window)
        const six = view.window === '6m'
        const change = series.collected < MIN_POINTS ? null : six ? changeOfWeeks(series.rows) : all.change30
        const span = `${series.points.length - 1} ${six ? 'weeks' : 'days'}`
        const move = movers(roles)
        const facts = [
            ['Is it worth applying today?', say.freshLine(stats.fresh)],
            ['Which day should I check?', say.weekdayLine(stats.weekdays)],
            ['Can a fresher get in?', say.entryLine({ entryShare: all.entry_share, exp: stats.exp })],
            ['Can I apply from abroad?', say.visaLine(stats.visa)],
            ['Do I need a degree?', say.degreeLine(stats.degree)],
            ['Is AI asked for?', say.aiLine(stats.ai)],
        ].filter(([, v]) => v)
        body = (
            <>
                <SampleNote data={data} />
                <p className="mk-note">{run ? `Updated ${dateLabel(run.day, true)}. ${count(run.boards, 'US')} company boards checked.` : ''}</p>
                <p className="mk-headline">{say.headline({ open: all.open, change, span, country: c })}</p>
                <Numbers items={[['Open jobs', count(all.open, c)], [run?.days >= 7 ? 'New in 7 days' : 'New so far', count(all.new7, c)], ['Companies hiring', count(all.companies, c)], [change === null ? 'Change' : `Change, ${span}`, signed(change) || 'Not yet']]} />
                <div className="mk-grid">
                    <Block title="How is hiring moving?" wide><Trend series={series} window={view.window} open={all.open} country={c} /></Block>
                    <PastTrend data={data} window={view.window} country={c} />
                    <Block title="Which roles are rising and falling?" wide>
                        {move.up.length || move.down.length ? (
                            <>
                                <p className="mk-note">30-day change, for roles with 100 or more open jobs.</p>
                                <div className="mk-pair is-even"><Movers title="Rising" list={move.up} base={base} search={search} /><Movers title="Falling" list={move.down} base={base} search={search} /></div>
                            </>
                        ) : <p className="mk-note">Not enough history yet. A change needs {MIN_POINTS} days of data.</p>}
                    </Block>
                    {fields.length > 0 && <Block title="Which fields have the most jobs?" finding={say.fieldLine(fields)}><Fields fields={fields} base={base} search={search} country={c} /></Block>}
                    {facts.length > 0 && (
                        <Block title="What else stands out?">
                            <dl className="mk-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
                        </Block>
                    )}
                    <Block title="Find a role" wide><RoleList roles={roles} fields={fields} base={base} search={search} country={c} /></Block>
                    <Tops stats={stats} country={c} />
                    <AboutData run={run} />
                </div>
            </>
        )
    }
    return (
        <div className="mk" aria-busy={q.isFetching || undefined}>
            <header className="mk-head"><h1>Job market</h1>{country && <Switches view={view} />}</header>
            {body}
        </div>
    )
}
