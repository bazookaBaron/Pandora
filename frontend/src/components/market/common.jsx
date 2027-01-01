// Parts shared by the overview and the role page, in both the public site and the app.
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Segmented } from '../ui'
import { useAuth } from '../../contexts/AuthContext'
import { useOnboarding } from '../../lib/allRoles'
import { lastView, rememberView } from '../../lib/useMarket'
import { COUNTRIES, COUNTRY_LABEL, MIN_POINTS, TECH_FIELDS, count, dateLabel, money, percent, rangeOf, signed } from '../../../lib/marketMath.js'
import { pastLine } from '../../../lib/marketText.js'
import { TimeChart } from './charts'
import './market.css'

const two = (n) => String(n).padStart(2, '0')
const today = () => { const d = new Date(); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` }

/**
 * What to show. Country and dates live in the address (?c=US&from=2026-10-01&to=2026-12-28), so links and Back work.
 * scope: people who chose a tech field at the start see tech jobs only. country is null while we still find out who this
 * is; a returning visitor starts from what they saw last time instead of waiting.
 */
export function useView() {
    const [params, setParams] = useSearchParams()
    const { user, loading } = useAuth() || {}
    const ob = useOnboarding()
    const [last] = useState(lastView)
    const row = ob.data?.row
    const waiting = loading || (!!user && ob.isPending && !ob.isError)
    const asked = COUNTRIES.includes(params.get('c')) ? params.get('c') : null
    const own = COUNTRIES.includes(row?.country) ? row.country : null
    const guess = !waiting ? own || last?.country || 'US' : last?.country || null
    const tech = row?.field_id ? TECH_FIELDS.includes(row.field_id) : !!user && ob.data?.experience === 'tech'
    const scope = waiting || ob.isError ? last?.scope || 'all' : tech ? 'tech' : 'all'
    // a first visit waits for the answer, so a tech user never sees the other jobs flash by
    const country = waiting && !last ? null : asked || guess
    const range = rangeOf(params.get('from'), params.get('to'), today())
    useEffect(() => { if (!waiting && country) rememberView({ country, scope }) }, [waiting, country, scope])

    const address = (c, r) => {
        const q = new URLSearchParams({ c: c || 'US' })
        if (r.from !== r.min) q.set('from', r.from)
        if (r.to !== r.max) q.set('to', r.to)
        return q
    }
    return {
        country, scope, range,
        setCountry: (c) => setParams(address(c, range)),
        setRange: (from, to) => setParams(address(country, rangeOf(from, to, today())), { replace: true }),
        search: `?${address(country, range)}`,
    }
}

export function useTitle(title) {
    useEffect(() => { if (title) document.title = `${title} | Vloombox` }, [title])
}

/** One date box. Half-typed dates stay in the box; only a real date inside the limits changes the page. */
function DateBox({ label, value, min, max, onPick }) {
    const [draft, setDraft] = useState(null)
    return (
        <label className="mk-date"><span>{label}</span>
            <input type="date" value={draft ?? value} min={min} max={max} required
                onChange={(e) => { const v = e.target.value; if (v && v >= min && v <= max) { setDraft(null); onPick(v) } else setDraft(v) }}
                onBlur={() => setDraft(null)} />
        </label>
    )
}

export function Switches({ view }) {
    const { from, to, min, max } = view.range
    return (
        <div className="mk-switches">
            <Segmented label="Country" value={view.country} onChange={view.setCountry} options={[{ value: 'US', label: 'US' }, { value: 'IN', label: 'India' }, { value: 'EU', label: 'Europe' }]} />
            <div className="mk-dates" role="group" aria-label="Dates, up to 6 months back">
                <DateBox label="From" value={from} min={min} max={to} onPick={(v) => view.setRange(v, to)} />
                <DateBox label="To" value={to} min={from} max={max} onPick={(v) => view.setRange(from, v)} />
            </div>
        </div>
    )
}

export const SampleNote = ({ data }) => (data?.sample ? <p className="mk-sample" role="note"><b>Sample data.</b> These numbers are made up for this preview.</p> : null)

export function Loading() {
    return <div className="mk-loading" role="status" aria-label="Loading"><span style={{ height: 28, width: '45%' }} /><span style={{ height: 44 }} /><span style={{ height: 22, width: '80%' }} /><span style={{ height: 200 }} /><span style={{ height: 200 }} /></div>
}

export function State({ title, children, action }) {
    return <div className="mk-state"><h2>{title}</h2>{children && <p>{children}</p>}{action}</div>
}
export const NotReady = ({ country }) => <State title="Not ready yet">We have no market numbers for {country === 'IN' ? 'India' : country === 'EU' ? 'Europe' : 'the US'} yet. We collect them once a day. Please come back soon.</State>
export const LoadError = ({ onRetry }) => <State title="This did not load" action={<button type="button" className="mk-btn is-line" onClick={() => onRetry()}>Try again</button>}>Check your connection and try again.</State>

/** A block of a page: a question, the answer in one sentence, then the detail. */
export function Block({ title, finding, children, wide }) {
    const id = `mk-${title.toLowerCase().replace(/[^a-z]+/g, '-')}`
    return (
        <section className={`mk-block${wide ? ' is-wide' : ''}`} aria-labelledby={id}>
            <h2 id={id}>{title}</h2>
            {finding && <p className="mk-finding">{finding}</p>}
            {children}
        </section>
    )
}

export const Numbers = ({ items }) => <dl className="mk-numbers">{items.filter((i) => i[1] !== null && i[1] !== undefined && i[1] !== '').map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>

const week = (d) => `Week of ${dateLabel(d)}`
const known = (points) => points.filter((x) => x.value !== null).length >= MIN_POINTS

/** Our own daily count over the chosen dates. */
export function Trend({ series, country }) {
    const byDay = series.unit === 'day'
    const fmt = (v) => count(v, country)
    if (series.collected < MIN_POINTS) {
        const have = `${series.collected} ${series.unit}${series.collected === 1 ? '' : 's'}`
        return <p className="mk-note">{series.collected ? `Our daily count has ${have} in these dates.` : 'Our daily count has nothing in these dates.'} The line needs {MIN_POINTS}.</p>
    }
    const when = byDay ? (d) => dateLabel(d) : week
    return (
        <>
            <div className="mk-pair">
                <TimeChart label={byDay ? 'Open jobs' : 'Open jobs, weekly average'} points={series.points.map((p) => ({ date: p.date, value: p.open }))} format={fmt} when={when} />
                <TimeChart label={byDay ? 'New jobs each day' : 'New jobs each week'} points={series.points.map((p) => ({ date: p.date, value: p.new }))} format={fmt} when={when} bars height={140} />
            </div>
            <p className="mk-note">These lines count every board we checked that {series.unit}, so a new or missed board moves them. The change in percent compares only the same boards.</p>
        </>
    )
}

/** Weekly charts of the older count. `alone` = it is the only count so far; else it stands apart and is never joined to ours. */
export function PastTrend({ past, country, alone, title }) {
    const fmt = (v) => count(v, country)
    if (past.collected < 2) return alone ? <Block title={title} wide><p className="mk-note">We have {past.collected ? 'one week' : 'no numbers'} in these dates. Choose a longer period.</p></Block> : null
    return (
        <Block title={alone ? title : `What happened since ${dateLabel(past.open[0].date, true)}?`} finding={alone ? null : pastLine(past)} wide>
            {!alone && <p className="mk-note">This is an older weekly count: fewer company boards, but jobs of any age. Do not compare its numbers with the ones above.</p>}
            <div className="mk-pair is-even">
                <TimeChart label="Open jobs" points={past.open} format={fmt} when={week} />
                <TimeChart label="New jobs each week" points={past.new} format={fmt} when={week} bars />
                {known(past.remote) && <TimeChart label="Jobs marked remote, %" points={past.remote} format={(v) => `${v}%`} when={week} />}
                {known(past.pay) && <TimeChart label="Middle advertised pay, US dollars a year" points={past.pay} format={(v) => money(v, 'USD')} when={week} />}
            </div>
            {past.split && <p className="mk-note">The week left blank is where we changed how we count. Compare weeks on the same side of it only.</p>}
        </Block>
    )
}

/** The first numbers of a page that has only the older count. */
export function PastNumbers({ past, country }) {
    return <Numbers items={[
        ['Open jobs', count(past.last.open, country)],
        [`New jobs, ${past.collected} ${past.collected === 1 ? 'week' : 'weeks'}`, count(past.added, country)],
        ['Marked remote', percent(past.last.remote_share)],
        [past.change === null ? 'Change' : `Change, ${past.weeks} weeks`, signed(past.change) || 'Not known'],
    ]} />
}

/** Where the numbers come from, and that they start later than the chosen first day. */
export function PastNote({ rows, past, range, country }) {
    const first = rows[0]?.week
    return (
        <p className="mk-note">
            {COUNTRY_LABEL[country]}.{past.last && ` Newest week in these dates: ${dateLabel(past.last.week, true)}.`}
            {first && first > range.from && ` Our numbers start on ${dateLabel(first, true)}.`}
        </p>
    )
}

export function AboutPast({ children }) {
    return (
        <Block title="About this data" wide>
            <ul className="mk-about">
                <li>We count jobs on the company job boards we check, once a week. This is not the whole job market.</li>
                {children}
                <li>Skills, companies, cities and levels are not in this weekly count. They come with our new daily count.</li>
            </ul>
        </Block>
    )
}

export function AboutData({ run }) {
    return (
        <Block title="About this data" wide>
            <ul className="mk-about">
                <li>We count jobs on the company job boards we check: posted in the last 15 days, in India in the last 60 days. This is not the whole job market.</li>
                {run && <li>Last update: {dateLabel(run.day, true)}. {count(run.boards, 'US')} company boards answered. {run.days} {run.days === 1 ? 'day' : 'days'} collected.</li>}
                {run?.unmappedShare != null && <li>{percent(run.unmappedShare)} of jobs fit no role in our list. They count only in the totals for all jobs.</li>}
                {run?.levelUnknownShare != null && <li>{percent(run.levelUnknownShare)} of jobs do not state a level.</li>}
                {run?.descShare != null && <li>We could read the advert text for {percent(run.descShare)} of jobs. Skills, visa, degree and AI figures come from those.</li>}
                {run?.payShare != null && <li>{percent(run.payShare)} of jobs state pay. Pay is what the advert says, for a year. It is shown only with enough adverts from enough companies.</li>}
                <li>We do not know how many people applied to a job, so we do not show it.</li>
            </ul>
        </Block>
    )
}
