// "/" for visitors (signed-in users go to /jobs, App.jsx): a search that works at once, the newest jobs, what Auto Apply does with a job, and the market.
// Everything countable comes from the public APIs; a part whose API is off or empty is left out, never filled in.
import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { applicationPricePaise } from '../../../config/tiers.js'
import { rolePath } from '../../../lib/marketMath.js'
import { apiFetch } from '../../lib/apiClient'
import { AUTOAPPLY_ENABLED, MARKET_ENABLED } from '../../lib/sections'
import { track, TRACK } from '../../lib/track'
import { useJobFacets, useJobSearch } from '../../lib/useJobs'
import { useMarketOverview } from '../../lib/useMarket'
import { CoLogo, Page, Seg, Sk, State, useStored } from '../kit'
import { payText, posted, rupees } from './jobs/format'
import { SearchBox } from './jobs/SearchBox'
import { Sign } from './jobs/Sign'
import { guessRegion, readState, REGIONS, writeState } from './jobs/state'
import { money, nf, PLACE, short } from './market/model'
import './Landing.css'

const ROWS = 9
const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone } catch { return '' } }
const jobsAt = (country, more = {}) => `/jobs?${writeState({ ...readState(new URLSearchParams(), country), ...more })}`

function Newest({ country, q }) {
    const jobs = q.data?.pages[0].jobs || []
    return (
        <section className="hm-new" aria-labelledby="hm-new-h">
            <h2 id="hm-new-h">Newest jobs in {PLACE[country]}</h2>
            {q.error && !q.data ? <State title={q.error.code === 'loading' ? 'The job list is loading' : undefined} error={q.error} onRetry={q.refetch} />
                : !q.data ? <ul aria-busy="true" aria-label="Loading jobs">{Array.from({ length: ROWS }, (_, i) => <li key={i} className="hm-sk"><Sk w={28} h={28} /><Sk w={`${46 + (i * 17) % 40}%`} /></li>)}</ul>
                    : !jobs.length ? <State title={`No jobs in ${PLACE[country]} right now`}>Choose another country above.</State>
                        : (
                            <ul>{jobs.slice(0, ROWS).map((j) => {
                                const when = posted(j)
                                return (
                                    <li key={j.key}>
                                        <Link to={`${jobsAt(country, { sort: 'newest' })}&job=${encodeURIComponent(j.key)}`}>
                                            <CoLogo company={j.company} slug={j.company_slug} logo={j.companyLogo} domain={j.companyDomain} />
                                            <span><b>{j.title}</b><small>{j.company}{j.city || j.location ? `, ${j.city?.label || j.location}` : ''}</small></span>
                                            <span className="num">{payText(j.pay) && <b>{payText(j.pay)}</b>}{!when.words && <small>{when.short}</small>}</span>
                                        </Link>
                                    </li>
                                )
                            })}</ul>
                        )}
            {jobs.length > 0 && <Link className="hm-all" to={jobsAt(country, { sort: 'newest' })}>All new jobs</Link>}
        </section>
    )
}

function Professions({ country, q }) {
    const fields = (q.data?.facets?.field || []).filter((f) => f.count > 0 && f.value !== 'none')
    if (q.data ? !fields.length : q.error) return null
    return (
        <nav className="hm-prof" aria-labelledby="hm-prof-h">
            <h2 id="hm-prof-h">Every profession</h2>
            {!q.data ? <ul aria-hidden="true">{Array.from({ length: 16 }, (_, i) => <li key={i}><Sk w={`${40 + (i * 23) % 40}%`} /></li>)}</ul>
                : <ul>{fields.map((f) => <li key={f.value}><Link to={jobsAt(country, { field: [f.value] })} title={f.label}><Sign field={f.value} /><span>{short(f.value)}</span><small className="num">{nf(f.count)}</small></Link></li>)}</ul>}
        </nav>
    )
}

/** One application from start to end, and what each end costs. */
function AutoApply() {
    const price = rupees(applicationPricePaise())
    const q = useQuery({ queryKey: ['autoapply-public'], queryFn: () => apiFetch('/api/autoapply/public', { timeout: 8000 }), staleTime: 5 * 60_000, retry: 1 })
    return (
        <section className="hm-auto" aria-labelledby="hm-auto-h">
            <div>
                <h2 id="hm-auto-h">Auto Apply: we fill in the forms</h2>
                <p>Pick jobs from the search, or let us find matching ones. We apply on the company’s own career site with your resume and answers.{q.data?.requires_plan ? ' It needs Pro or Max.' : ''}</p>
                <Link className="nui-btn is-line" to="/autoapply" onClick={() => track(TRACK.CTA_CLICK, { id: 'landing_autoapply', section: 'autoapply' })}>Set up Auto Apply</Link>
            </div>
            <table>
                <thead><tr><th scope="col">What happens</th><th scope="col">You pay</th></tr></thead>
                <tbody>
                    <tr><td>The form asks something new<small>You answer once. We use it again on later forms.</small></td><td>Nothing yet</td></tr>
                    <tr><td>We submit the application<small>You see the time and every answer we gave.</small></td><td><b className="num">{price}</b></td></tr>
                    <tr><td>We could not submit it<small>The held amount goes back to your wallet.</small></td><td><b className="num">₹0</b></td></tr>
                </tbody>
            </table>
        </section>
    )
}

function Market({ country }) {
    const { data, error } = useMarketOverview(country, 'all')
    if (error || (data && (!data.ready || !data.roles?.length))) return null
    const here = data?.country === country ? data : null
    const roles = here ? [...here.roles].sort((a, b) => b.open - a.open).slice(0, 6) : []
    const top = Math.max(...roles.map((r) => r.open), 1)
    const pay = roles.some((r) => r.pay_p50)
    return (
        <section className="hm-market" aria-labelledby="hm-market-h">
            <h2 id="hm-market-h">Most wanted in {PLACE[country]}</h2>
            <table aria-busy={!here}>
                <thead><tr><th scope="col">Job title</th><th scope="col">Open jobs</th>{pay && <th scope="col">Middle pay</th>}</tr></thead>
                <tbody>{here ? roles.map((r) => (
                    <tr key={r.role}>
                        <th scope="row"><Link to={`${rolePath('/market', r.role)}?c=${country}`}>{r.label}</Link></th>
                        <td><i style={{ '--part': r.open / top }} /><span className="num">{nf(r.open)}</span></td>
                        {pay && <td className="num">{r.pay_p50 ? money(r.pay_p50, r.pay_cur) : 'Not enough data'}</td>}
                    </tr>
                )) : Array.from({ length: 6 }, (_, i) => <tr key={i}><th scope="row"><Sk w={`${40 + (i * 19) % 40}%`} /></th><td><Sk w={`${90 - i * 9}%`} /></td></tr>)}</tbody>
            </table>
            <Link className="hm-all" to={`/market?c=${country}`}>Pay, skills and cities by job title</Link>
        </section>
    )
}

export default function Landing() {
    const navigate = useNavigate()
    const [saved, setSaved] = useStored('jobs.region')
    const country = REGIONS.some(([v]) => v === saved) ? saved : guessRegion(zone())
    const input = useRef(null)
    const q = useJobSearch({ country }, 'newest')
    const facets = useJobFacets({ country })
    const off = q.error?.code === 'not_enabled'
    const total = q.data && !q.isPlaceholderData ? q.data.pages[0].total : null

    // the next page is most likely the job search: have its code ready
    useEffect(() => {
        const idle = window.requestIdleCallback || ((f) => setTimeout(f, 1500))
        const id = idle(() => { import('./Jobs').catch(() => {}) })
        return () => (window.cancelIdleCallback || clearTimeout)(id)
    }, [])

    const search = (text) => {
        track(TRACK.CTA_CLICK, { id: 'landing_search', section: 'jobs' })
        navigate(jobsAt(country, { q: text }))
    }
    const pick = (kind, value) => {
        if (kind !== 'country') return navigate(jobsAt(country, { [kind]: [value] }))
        const to = value === 'IN' || value === 'US' ? value : 'EU'
        setSaved(to)
        navigate(jobsAt(to))
    }
    return (
        <Page name="home" title="We Apply to Jobs for You">
            <header className="hm-top">
                <h1>{off ? 'We apply to jobs for you' : 'Find a job. We can apply for you.'}</h1>
                {!off && (
                    <form role="search" onSubmit={(e) => { e.preventDefault(); search(input.current?.value.trim() || '') }}>
                        <SearchBox q="" onSearch={(t) => t && search(t)} onPick={pick} inputRef={input} />
                        <Seg label="Where" value={country} onChange={setSaved} options={REGIONS} />
                        <button type="submit" className="nui-btn">Search</button>
                    </form>
                )}
                {!off && <p className="num" aria-live="polite">{total ? `${nf(total)} open jobs in ${PLACE[country]}. Free to search, no account needed.` : 'Free to search, no account needed.'}</p>}
            </header>
            {!off && <div className="hm-jobs"><Newest country={country} q={q} /><Professions country={country} q={facets} /></div>}
            {AUTOAPPLY_ENABLED && <AutoApply />}
            <div className="hm-last">
                {MARKET_ENABLED && <Market country={country} />}
                <ul className="hm-more" aria-label="Also here">
                    <li><Link to="/contacts">Hiring contacts</Link><p>Recruiters and HR teams by company, next to the jobs they have open. Free with an account.</p></li>
                    <li><Link to="/optimizer">Resume check</Link><p>Add your resume and a job ad. You get a PDF written for that job and a list of what is still missing. Needs Pro or Max.</p></li>
                    <li><Link to="/pricing">Pricing</Link><p>What is free, what Pro and Max add, and what an application costs.</p></li>
                </ul>
            </div>
        </Page>
    )
}
