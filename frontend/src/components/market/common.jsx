// Parts shared by the overview and the role page, in both the public site and the app.
import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Segmented } from '../ui'
import { useAuth } from '../../contexts/AuthContext'
import { useOnboarding } from '../../lib/allRoles'
import { COUNTRIES, MIN_POINTS, OWN_WEEKS, WINDOWS, count, dailySeries, dateLabel, money, pastSeries, percent, weeklySeries } from '../../../lib/marketMath.js'
import { pastLine } from '../../../lib/marketText.js'
import { TimeChart } from './charts'
import './market.css'

const KEY = 'vb_market_country'
const saved = () => { try { const v = window.localStorage.getItem(KEY); return COUNTRIES.includes(v) ? v : null } catch { return null } }

/** Country and window live in the address (?c=US&w=30d), so links and Back work. country is null while we still find out. */
export function useView() {
    const [params, setParams] = useSearchParams()
    const { user, loading } = useAuth() || {}
    const ob = useOnboarding()
    const own = ob.data?.row?.country
    const asked = params.get('c')
    const waiting = loading || (!!user && ob.isPending && !ob.isError)
    const country = COUNTRIES.includes(asked) ? asked : waiting ? null : (COUNTRIES.includes(own) ? own : saved() || 'US')
    const window_ = params.get('w') === '6m' ? '6m' : '30d'
    const set = (k, v) => {
        const next = new URLSearchParams(params)
        next.set('c', country || 'US'); next.set('w', window_); next.set(k, v)
        if (k === 'c') { try { window.localStorage.setItem(KEY, v) } catch { /* blocked */ } }
        setParams(next)
    }
    return { country, window: window_, set, search: `?c=${country || 'US'}&w=${window_}` }
}

export function useTitle(title) {
    useEffect(() => { if (title) document.title = `${title} | Vloombox` }, [title])
}

export function Switches({ view }) {
    return (
        <div className="mk-switches">
            <Segmented label="Country" value={view.country} onChange={(v) => view.set('c', v)} options={[{ value: 'US', label: 'US' }, { value: 'IN', label: 'India' }, { value: 'EU', label: 'Europe' }]} />
            <Segmented label="Time window" value={view.window} onChange={(v) => view.set('w', v)} options={[{ value: '30d', label: '30 days' }, { value: '6m', label: '6 months' }]} />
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

/** The rows of the chosen window as a series with gaps. */
export const windowSeries = (data, window_) => (window_ === '6m' ? weeklySeries(data.weekly) : dailySeries(data.daily))

/** "18 of 30 days collected", and the charts once there are enough points for a line. */
export function Trend({ series, window: window_, open, country }) {
    const { unit, span } = WINDOWS[window_]
    const enough = series.collected >= MIN_POINTS
    const note = series.collected < span ? `${series.collected} of ${span} ${unit}s collected.` : null
    const when = (d) => (window_ === '6m' ? `Week of ${dateLabel(d)}` : dateLabel(d))
    const fmt = (v) => count(v, country)
    if (!enough) {
        return <p className="mk-note">{note} The trend line starts after {MIN_POINTS} {unit}s.{typeof open === 'number' ? ` Open now: ${fmt(open)}.` : ''}</p>
    }
    return (
        <>
            {note && <p className="mk-note">{note}</p>}
            <div className="mk-pair">
                <TimeChart label={window_ === '6m' ? 'Open jobs, weekly average' : 'Open jobs'} points={series.points.map((p) => ({ date: p.date, value: p.open }))} format={fmt} when={when} />
                <TimeChart label={window_ === '6m' ? 'New jobs each week' : 'New jobs each day'} points={series.points.map((p) => ({ date: p.date, value: p.new }))} format={fmt} when={when} bars height={140} />
            </div>
            <p className="mk-note">These lines count every board we checked that {unit}, so a new or missed board moves them. The change in percent compares only the same boards.</p>
        </>
    )
}

/** The 6 month view: weekly history from an older count, as its own charts. Never joined to our own line. */
export function PastTrend({ data, window: window_, country }) {
    if (window_ !== '6m' || !data.past?.length || (data.weekly?.length || 0) >= OWN_WEEKS) return null
    const p = pastSeries(data.past)
    if (p.collected < MIN_POINTS) return null
    const when = (d) => `Week of ${dateLabel(d)}`
    const fmt = (v) => count(v, country)
    const known = (points) => points.filter((x) => x.value !== null).length >= MIN_POINTS
    return (
        <Block title={`What happened since ${dateLabel(p.open[0].date, true)}?`} finding={pastLine(p)} wide>
            <p className="mk-note">This is an older count: fewer company boards, but jobs of any age. Do not compare its numbers with the ones above.</p>
            <div className="mk-pair is-even">
                <TimeChart label="Open jobs, older count" points={p.open} format={fmt} when={when} />
                <TimeChart label="New jobs each week, older count" points={p.new} format={fmt} when={when} bars />
                {known(p.remote) && <TimeChart label="Jobs marked remote, %" points={p.remote} format={(v) => `${v}%`} when={when} />}
                {known(p.pay) && <TimeChart label="Middle advertised pay, US dollars a year" points={p.pay} format={(v) => money(v, 'USD')} when={when} />}
            </div>
            {p.split && <p className="mk-note">We changed how we count in the weeks left blank. Compare weeks on the same side of a gap only.</p>}
        </Block>
    )
}

export function AboutData({ run }) {
    return (
        <Block title="About this data" wide>
            <ul className="mk-about">
                <li>We count jobs on the company job boards we check, posted in the last 15 days. This is not the whole job market.</li>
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
