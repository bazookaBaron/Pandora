import { Link, useNavigate, useParams } from 'react-router-dom'
import { useOnboarding } from '../../lib/allRoles'
import { useMarketOverview, useMarketRole } from '../../lib/useMarket'
import { AUTOAPPLY_ENABLED } from '../../lib/sections'
import { rememberRole } from '../../lib/marketPrefill'
import { COUNTRY_LABEL, COUNTRY_NAME, MIN_SAMPLE, count, dateLabel, money, ownSeries, pastRoles, pastSeries, percent, rolePath, share, signed } from '../../../lib/marketMath.js'
import * as say from '../../../lib/marketText.js'
import { AboutData, AboutPast, Block, LoadError, Loading, NotReady, Numbers, PastNote, PastNumbers, PastTrend, SampleNote, State, Switches, Trend, useTitle, useView } from '../../components/market/common'
import { Bars, PayRanges, Split, Weekdays } from '../../components/market/charts'

const LEVELS = [['entry', 'Entry'], ['mid', 'Mid'], ['senior', 'Senior'], ['lead', 'Lead'], ['unknown', 'Not stated']]
const BANDS = [['0-2', '0 to 2 years'], ['3-5', '3 to 5 years'], ['6-9', '6 to 9 years'], ['10+', '10 years or more']]
const MODES = [['remote', 'Remote'], ['hybrid', 'Hybrid'], ['onsite', 'On site'], ['unknown', 'Not stated']]
const TYPES = [['full_time', 'Full time'], ['part_time', 'Part time'], ['contract', 'Contract'], ['internship', 'Internship'], ['unknown', 'Not stated']]

/** A percent of the whole; the plain number when the whole is too small for a percent. */
const part = (n, total, country) => (total >= MIN_SAMPLE ? percent(n / total) : count(n, country))
const unit = (total, one) => (total >= MIN_SAMPLE ? `Share of ${one}` : one[0].toUpperCase() + one.slice(1))

/** Bars in a fixed order (levels, years). */
function Ordered({ list, names, caption, head, country }) {
    const total = list.reduce((a, x) => a + x.n, 0)
    const items = names.map(([k, label]) => ({ k, label, x: list.find((i) => i.k === k) })).filter((i) => i.x && total)
    return <Bars caption={caption} head={[head, unit(total, 'jobs')]} scale={total} items={items.map((i) => ({ key: i.k, label: i.label, value: i.x.n, text: part(i.x.n, total, country) }))} />
}

const parts = (obj, names) => names.map(([key, label]) => ({ key, label, n: obj[key] || 0, unknown: key === 'unknown' }))

/** Into the normal job title step with this role ticked. Signed-out visitors sign in and come back. */
function ApplyButton({ role }) {
    const navigate = useNavigate()
    const ob = useOnboarding({ anonymous: true })
    const to = ob.data?.enabled ? '/apply/new' : AUTOAPPLY_ENABLED ? '/autoapply' : null
    if (!to) return null
    return <button type="button" className="mk-btn" onClick={() => { rememberRole(role); navigate(to) }}>Auto apply to these jobs</button>
}

function Pay({ row }) {
    const pay = row.stats?.pay
    if (!pay?.p50) {
        return <Block title="What does it pay?" finding="Not enough pay data yet."><p className="mk-note">We show pay only with 30 or more adverts that state it, from 10 or more companies.</p></Block>
    }
    const fmt = (v) => money(v, pay.cur) || '–'
    const rows = [{ key: 'all', label: 'All experience', n: pay.n, p25: pay.p25, p50: pay.p50, p75: pay.p75 },
        ...(pay.by_exp || []).filter((r) => r.p25 && r.p75).map((r) => ({ key: r.k, ...r, label: BANDS.find(([k]) => k === r.k)?.[1] || r.k }))]
    return (
        <Block title="What does it pay?" finding={say.payLine(pay)}>
            <PayRanges caption="Yearly pay" rows={rows} format={fmt} />
            <p className="mk-note">From {pay.n} adverts from {pay.companies} companies. Yearly pay as the advert states it.</p>
        </Block>
    )
}

function GetIn({ row, country }) {
    const s = row.stats || {}
    const degree = say.degreeLine(s.degree)
    const visa = say.visaLine(s.visa)
    if (!s.exp?.bands?.length && !s.levels?.length && !degree && !visa) return null
    return (
        <Block title="Can I get in?" finding={say.entryLine({ entryShare: row.entry_share, exp: s.exp })}>
            {s.exp?.bands?.length > 0 && <><h3>Years of experience asked for</h3><Ordered list={s.exp.bands} names={BANDS} caption="Years of experience asked for" head="Years" country={country} /><p className="mk-note">From {count(s.exp.n, country)} adverts that state it.</p></>}
            {s.levels?.length > 0 && <><h3>Level</h3><Ordered list={s.levels} names={LEVELS} caption="Job level" head="Level" country={country} /></>}
            {degree && <p>{degree}</p>}
            {visa && <><h3>Visa support</h3><p>{visa}</p><Split caption="Visa support" percent={percent} parts={[{ key: 'yes', label: 'Offered', n: s.visa.yes }, { key: 'no', label: 'Refused', n: s.visa.no }, { key: 'unknown', label: 'Not stated', n: s.visa.n - s.visa.yes - s.visa.no, unknown: true }]} /></>}
        </Block>
    )
}

function Skills({ row, country }) {
    const s = row.stats || {}
    const ai = say.aiLine(s.ai)
    if (!s.skills?.top?.length && !ai) return null
    const pay = s.pay
    return (
        <Block title="What skills do they ask for?" finding={say.skillLine(s.skills)}>
            {s.skills?.top?.length > 0 && (
                <>
                    <Bars caption="Skills asked for" head={['Skill', unit(s.skills.n, 'adverts')]} scale={s.skills.n}
                        items={s.skills.top.map((k) => ({
                            key: k.k, label: k.k, value: k.n, text: part(k.n, s.skills.n, country),
                            sub: k.pay_p50 && pay ? `Middle pay with this skill ${money(k.pay_p50, pay.cur)}, from ${k.pay_n} adverts. All adverts: ${money(pay.p50, pay.cur)}.` : null,
                        }))} />
                    <p className="mk-note">Out of {count(s.skills.n, country)} adverts whose text we could read.</p>
                </>
            )}
            {ai && <p>{ai}</p>}
        </Block>
    )
}

function Who({ row, country }) {
    const s = row.stats || {}
    if (!s.companies?.length) return null
    const fresh = s.new_companies
    return (
        <Block title="Who is hiring?" finding={say.companyLine({ top5: s.top5_share, open: row.open, country, companies: row.companies })}>
            <Bars caption="Companies with the most open jobs" head={['Company', 'Open jobs']} items={s.companies.map((c) => ({ key: c.slug, label: c.name, value: c.n, text: count(c.n, country) }))} />
            {fresh?.top?.length > 0 && (
                <>
                    <h3>Started hiring for this</h3>
                    <p className="mk-note">{count(fresh.n, country)} {fresh.n === 1 ? 'company' : 'companies'} started recently.</p>
                    <ul className="mk-chips">{fresh.top.map((c) => <li key={c.slug}>{c.name}</li>)}</ul>
                </>
            )}
        </Block>
    )
}

function Where({ row, country }) {
    const s = row.stats || {}
    if (!s.cities?.length && !((s.modes || s.types) && row.open >= MIN_SAMPLE)) return null
    return (
        <Block title="Where and how will I work?" finding={say.placeLine({ cities: s.cities, remoteShare: row.remote_share, open: row.open })}>
            {s.cities?.length > 0 && <><h3>Cities</h3><Bars caption="Cities with the most open jobs" head={['City', 'Open jobs']} items={s.cities.map((c) => ({ key: c.k, label: c.k, value: c.n, text: count(c.n, country) }))} /></>}
            {s.modes && row.open >= MIN_SAMPLE && <><h3>Work mode</h3><Split caption="Work mode" percent={percent} parts={parts(s.modes, MODES)} /></>}
            {s.types && row.open >= MIN_SAMPLE && <><h3>Job type</h3><Split caption="Job type" percent={percent} parts={parts(s.types, TYPES)} /></>}
        </Block>
    )
}

function When({ row, country, days }) {
    const s = row.stats || {}
    const closing = say.closingLine({ closed7: row.closed7, open: row.open, days, country })
    const day = say.weekdayLine(s.weekdays)
    const fresh = s.fresh?.known >= say.MIN_SAMPLE ? s.fresh : null
    const hasDays = s.weekdays?.some((v) => v > 0)
    if (!fresh && !closing && !hasDays) return null
    return (
        <Block title="When should I apply?" finding={say.freshLine(s.fresh)}>
            {fresh && <Bars caption="How new the open jobs are" head={['Posted', 'Share of jobs']} scale={fresh.known}
                items={[['d1', 'In the last day'], ['d3', 'In the last 3 days'], ['d7', 'In the last 7 days']].filter(([k]) => typeof fresh[k] === 'number').map(([k, label]) => ({ key: k, label, value: fresh[k], text: percent(share(fresh[k], fresh.known)) }))} />}
            {closing && <p>{closing}</p>}
            {hasDays && <><h3>Posting days</h3>{day && <p>{day}</p>}<Weekdays caption="Jobs posted by weekday" values={s.weekdays} names={say.WEEKDAYS} /></>}
        </Block>
    )
}

function Titles({ row, country }) {
    const titles = row.stats?.titles
    if (!titles?.length) return null
    return (
        <Block title="What titles do they use?" finding={say.titleLine(titles)}>
            <ul className="mk-plain">{titles.map((t) => <li key={t.k}><span>{t.k}</span><span className="mk-num">{count(t.n, country)}</span></li>)}</ul>
            <p className="mk-note">Search for these, and use the one that fits on your resume.</p>
        </Block>
    )
}

/** A field page lists its roles. */
function FieldRoles({ field, country, scope, range, base, search }) {
    const q = useMarketOverview(country, scope)
    const d = q.data?.country === country ? q.data : null
    const list = (d ? (d.basis === 'past' ? pastRoles(d, range) : d.roles) : []).filter((r) => r.field === field).sort((a, b) => b.open - a.open)
    if (!list.length) return null
    return (
        <Block title="Which roles are in this field?" wide>
            <ul className="mk-rows is-cols">{list.map((r) => <li key={r.role}><Link to={`${rolePath(base, r.role)}${search}`}><span><b>{r.label}</b></span><span className="mk-num">{count(r.open, country)}</span></Link></li>)}</ul>
        </Block>
    )
}

function Close({ related, field, base, search }) {
    if (!related.length && !field) return null
    return (
        <Block title="Which roles are close to this?">
            <ul className="mk-chips">
                {related.map((r) => <li key={r.role}><Link to={`${rolePath(base, r.role)}${search}`}>{r.label}</Link></li>)}
                {field && <li><Link to={`${rolePath(base, field.role)}${search}`}>All of {field.label}</Link></li>}
            </ul>
        </Block>
    )
}

const Apply = ({ row, data }) => (row.kind === 'role' ? (
    <div className="mk-apply">
        <ApplyButton role={row.label} />
        {data.applyable != null && <p className="mk-note">Jobs we can apply to for you: <b>{count(data.applyable, data.country)}</b></p>}
    </div>
) : null)

function PastView({ data, view, base }) {
    const { role: row, country: c } = data
    const { range, search, scope } = view
    const past = pastSeries(data.past, range)
    const pay = money(past.last?.pay_usd_p50, 'USD')
    const isField = row.kind === 'field'
    return (
        <>
            <PastNote rows={data.past} past={past} range={range} country={c} />
            {past.last && <><p className="mk-headline">{say.pastHeadline({ ...past, country: c, label: isField ? null : row.label })}</p><PastNumbers past={past} country={c} /></>}
            <Apply row={row} data={data} />
            <div className="mk-grid">
                <PastTrend past={past} country={c} alone title="How many jobs are open?" />
                {isField && <FieldRoles field={row.field} country={c} scope={scope} range={range} base={base} search={search} />}
                {pay && <Block title="What does it pay?" finding={`The middle advertised pay is ${pay} a year.`}><p className="mk-note">In US dollars, from adverts that state it, in the week of {dateLabel(past.last.week)}.</p></Block>}
                <Close related={[]} field={data.field} base={base} search={search} />
                <AboutPast>{isField && <li>This field is the sum of the roles listed here, not of every job in it.</li>}</AboutPast>
            </div>
        </>
    )
}

function OwnView({ data, view, base }) {
    const { role: row, country: c, run } = data
    const { range, search, scope } = view
    const series = ownSeries(data, range)
    const change = row.open < MIN_SAMPLE ? null : series.change
    const span = `${series.points.length - 1} ${series.unit}s`
    return (
        <>
            <p className="mk-note">{COUNTRY_LABEL[c]}. {run ? `Updated ${dateLabel(run.day, true)}.` : ''}</p>
            <p className="mk-headline">{say.headline({ open: row.open, change, span, country: c, label: row.kind === 'role' ? row.label : null })}</p>
            <Numbers items={[['Open jobs now', count(row.open, c)], [run?.days >= 7 ? 'New in 7 days' : 'New so far', count(row.new7, c)], ['Companies hiring', count(row.companies, c)], [change === null ? 'Change' : `Change, ${span}`, signed(change) || 'Not yet']]} />
            <Apply row={row} data={data} />
            <div className="mk-grid">
                <Block title="How many jobs are open?" wide><Trend series={series} country={c} /></Block>
                <PastTrend past={pastSeries(data.past, range)} country={c} />
                {row.kind === 'field' && <FieldRoles field={row.field} country={c} scope={scope} range={range} base={base} search={search} />}
                <Pay row={row} />
                <GetIn row={row} country={c} />
                <Skills row={row} country={c} />
                <Who row={row} country={c} />
                <Where row={row} country={c} />
                <When row={row} country={c} days={run?.days} />
                <Titles row={row} country={c} />
                <Close related={row.stats?.related || []} field={data.field} base={base} search={search} />
                <AboutData run={run} />
            </div>
        </>
    )
}

export default function MarketRole({ base }) {
    const { role: slug } = useParams()
    const view = useView()
    const { country, search } = view
    const q = useMarketRole(slug, country)
    const data = q.data
    const row = data?.found ? data.role : null
    const label = row?.label || data?.label
    useTitle(label ? `${label} jobs` : 'Job Market Trends')

    let body
    if (q.isError && !data) {
        body = q.error?.status === 404
            ? (q.error.code === 'not_found' ? <State title="Role not found" action={<Link className="mk-btn is-line" to={`${base}${search}`}>See all roles</Link>}>We have no numbers for this role.</State> : <NotReady country={country} />)
            : <LoadError onRetry={q.refetch} />
    } else if (!data || !country) body = <Loading />
    else if (!data.ready) body = <><SampleNote data={data} /><NotReady country={country} /></>
    else if (!row) {
        body = (
            <>
                <SampleNote data={data} />
                <State title={`No ${label} jobs in ${COUNTRY_NAME[country]}`} action={<div className="mk-acts">{data.countries.map((c) => <button key={c} type="button" className="mk-btn is-line" onClick={() => view.setCountry(c)}>See {COUNTRY_LABEL[c]}</button>)}</div>}>
                    We counted none there. {data.countries.length ? 'This role is open in another country.' : ''}
                </State>
            </>
        )
    } else {
        const View = data.basis === 'past' ? PastView : OwnView
        body = <><SampleNote data={data} /><View data={data} view={view} base={base} /></>
    }
    return (
        <div className="mk">
            <header className="mk-head">
                <div><Link className="mk-back" to={`${base}${search}`}>All roles</Link><h1>{label || 'Job Market Trends'}</h1></div>
                {country && <Switches view={view} />}
            </header>
            {body}
        </div>
    )
}
