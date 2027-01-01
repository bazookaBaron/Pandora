import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Segmented } from '../../components/ui'
import { useMarketOverview } from '../../lib/useMarket'
import { COUNTRY_LABEL, count, dateLabel, fieldsOf, movers, ownSeries, pastRoles, pastSeries, percent, rolePath, share, signed } from '../../../lib/marketMath.js'
import * as say from '../../../lib/marketText.js'
import { AboutData, AboutPast, Block, LoadError, Loading, NotReady, Numbers, PastNote, PastNumbers, PastTrend, SampleNote, Switches, Trend, useTitle, useView } from '../../components/market/common'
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

function Moving({ roles, note, base, search }) {
    const move = movers(roles)
    if (!move.up.length && !move.down.length) return null
    return (
        <Block title="Which roles are rising and falling?" wide>
            <p className="mk-note">{note}</p>
            <div className="mk-pair is-even"><Movers title="Rising" list={move.up} base={base} search={search} /><Movers title="Falling" list={move.down} base={base} search={search} /></div>
        </Block>
    )
}

/** Only the weekly count exists: demand, movers, fields and roles for the chosen dates. */
function PastView({ data, range, base, search }) {
    const c = data.country
    const tech = data.scope === 'tech'
    const past = pastSeries(data.past, range)
    const roles = pastRoles(data, range)
    const fields = fieldsOf(roles, data.fieldLabels)
    const trend = <PastTrend past={past} country={c} alone title="How is hiring moving?" />
    const note = <PastNote rows={data.past} past={past} range={range} country={c} />
    if (!past.last) return <>{note}<div className="mk-grid">{trend}</div></>
    const weeks = past.since ? `Change between the weeks of ${dateLabel(past.since)} and ${dateLabel(past.last.week)}` : null
    return (
        <>
            {note}
            <p className="mk-headline">{say.pastHeadline({ ...past, country: c, label: tech ? 'tech' : null })}</p>
            <PastNumbers past={past} country={c} />
            <div className="mk-grid">
                {trend}
                {weeks && <Moving roles={roles} base={base} search={search} note={`${weeks}, for roles with 100 or more open jobs.`} />}
                {fields.length > 0 && (
                    <Block title="Which fields have the most jobs?" finding={say.fieldLine(fields)} wide>
                        <Fields fields={fields} base={base} search={search} country={c} />
                        <p className="mk-note">Counted in the {roles.length} roles below, not in every job.</p>
                    </Block>
                )}
                <Block title="Find a role" wide><RoleList roles={roles} fields={fields} base={base} search={search} country={c} note={`${weeks ? `${weeks}. ` : ''}Pay is in US dollars.`} /></Block>
                <AboutPast>{tech && <li>Tech jobs are the jobs in the {data.pastRoles.length} tech roles we follow.</li>}</AboutPast>
            </div>
        </>
    )
}

function OwnView({ data, range, base, search }) {
    const { all, run, fields, roles } = data
    const c = data.country
    const tech = data.scope === 'tech'
    const stats = all.stats || {}
    const series = ownSeries(data, range)
    const past = pastSeries(data.past, range)
    const span = `${series.points.length - 1} ${series.unit}s`
    // until our own count can compare days, the older count tells which roles move
    const moved = roles.some((r) => r.change30 !== null)
    const facts = [
        ['Is it worth applying today?', say.freshLine(stats.fresh)],
        ['Which day should I check?', say.weekdayLine(stats.weekdays)],
        ['Can a fresher get in?', say.entryLine({ entryShare: all.entry_share, exp: stats.exp })],
        ['Can I apply from abroad?', say.visaLine(stats.visa)],
        ['Do I need a degree?', say.degreeLine(stats.degree)],
        ['Is AI asked for?', say.aiLine(stats.ai)],
    ].filter(([, v]) => v)
    return (
        <>
            <p className="mk-note">{COUNTRY_LABEL[c]}. {run ? `Updated ${dateLabel(run.day, true)}. ${count(run.boards, 'US')} company boards checked.` : ''}</p>
            <p className="mk-headline">{say.headline({ open: all.open, change: series.change, span, country: c, label: tech ? 'tech' : null })}</p>
            <Numbers items={[['Open jobs now', count(all.open, c)], [run?.days >= 7 ? 'New in 7 days' : 'New so far', count(all.new7, c)],
                all.companies != null ? ['Companies hiring', count(all.companies, c)] : ['Marked remote', percent(all.remote_share)],
                [series.change === null ? 'Change' : `Change, ${span}`, signed(series.change) || 'Not yet']]} />
            <div className="mk-grid">
                <Block title="How is hiring moving?" wide><Trend series={series} country={c} /></Block>
                <PastTrend past={past} country={c} />
                {moved ? <Moving roles={roles} base={base} search={search} note="30-day change, for roles with 100 or more open jobs." />
                    : past.since && <Moving roles={pastRoles(data, range)} base={base} search={search} note={`From the older weekly count: change between the weeks of ${dateLabel(past.since)} and ${dateLabel(past.last.week)}, for roles with 100 or more open jobs.`} />}
                {fields.length > 0 && <Block title="Which fields have the most jobs?" finding={say.fieldLine(fields)}><Fields fields={fields} base={base} search={search} country={c} /></Block>}
                {facts.length > 0 && (
                    <Block title="What else stands out?">
                        <dl className="mk-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
                    </Block>
                )}
                <Block title="Find a role" wide><RoleList roles={roles} fields={fields} base={base} search={search} country={c} note={moved ? 'Change is over 30 days.' : undefined} /></Block>
                <Tops stats={stats} country={c} />
                <AboutData run={run} />
            </div>
        </>
    )
}

export default function MarketOverview({ base }) {
    const view = useView()
    const { country, scope, range, search } = view
    const q = useMarketOverview(country, scope)
    useTitle('Job Market Trends')
    const data = q.data

    let body
    if (q.isError && !data) body = q.error?.status === 404 ? <NotReady country={country} /> : <LoadError onRetry={q.refetch} />
    else if (!data || !country) body = <Loading />
    else if (!data.ready) body = <><SampleNote data={data} /><NotReady country={data.country} /></>
    else {
        const View = data.basis === 'past' ? PastView : OwnView
        body = <><SampleNote data={data} /><View data={data} range={range} base={base} search={search} /></>
    }
    return (
        <div className="mk" aria-busy={q.isFetching || undefined}>
            <header className="mk-head"><h1>Job Market Trends</h1>{country && <Switches view={view} />}</header>
            {body}
        </div>
    )
}
