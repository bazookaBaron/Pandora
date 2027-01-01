// Job search (demo: design/v3/pages/jobs.js). Filters live in the address; the parts are in pages/jobs/.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useJobFacets, useJobSearch } from '../../lib/useJobs'
import { authPathFor } from '../../lib/returnTo'
import { useMediaQuery } from '../../lib/useMediaQuery'
import { openCart, useCartOpen } from '../cart'
import { CoLogo, getStored, Icon, Page, setStored, Sk, State, toast, useStored } from '../kit'
import { useScope } from '../scope'
import { AutoSwitch, FilterButton, FilterSheet, labelOf, learnFacets } from './jobs/Filters'
import { age, count, MODE, payAt, payBar, payText, PAY_SCALE } from './jobs/format'
import { JobBox } from './jobs/JobBox'
import { SearchBox } from './jobs/SearchBox'
import { Sign } from './jobs/Sign'
import { apiFilters, clearAll, clearOne, FILTERS, filterOf, guessRegion, listsFor, onFilters, readState, REGIONS, sortsFor, writeState } from './jobs/state'
import { useCartActions } from './jobs/useCartActions'
import './jobs/Cart.css'
import './Jobs.css'

const EMPTY = []
const OFF = [{}, 'newest']

/** One or two lists read one after the other, as one. */
function useJobList(s, scope) {
    const lists = listsFor(s, scope)
    const a = useJobSearch(...lists[0], { enabled: !s.saved })
    const aLast = a.data?.pages.at(-1)
    const two = !!lists[1]
    const aDone = two && !a.isPlaceholderData && !!aLast && !aLast.next && !aLast.more_needs
    const b = useJobSearch(...(lists[1] || OFF), { enabled: aDone && !s.saved })
    const facets = useJobFacets(apiFilters(s, scope), { enabled: !s.saved })
    const now = aDone && b.data ? b : a
    const jobs = useMemo(() => {
        const seen = new Set()
        // a page can come twice when a new file goes live while someone is reading
        return [...(a.data?.pages || EMPTY), ...((aDone && b.data?.pages) || EMPTY)].flatMap((p) => p.jobs).filter((j) => !seen.has(j.key) && seen.add(j.key))
    }, [a.data, b.data, aDone])
    return {
        jobs, facets: facets.data?.facets, first: a.data?.pages[0],
        total: two ? (facets.isPlaceholderData ? undefined : facets.data?.total) : a.data?.pages[0].total,
        pending: a.isPending || (aDone && b.isPending && !jobs.length), stale: a.isPlaceholderData, error: a.error || (aDone && b.error) || null,
        more: now.hasNextPage, loadMore: now.fetchNextPage, loading: now.isFetchingNextPage || (aDone && b.isFetching && !b.data),
        needs: now.data?.pages.at(-1)?.more_needs, retry: () => { a.refetch(); if (aDone) b.refetch() },
    }
}

const Range = ({ pay, region }) => {
    const bar = payBar(pay, region)
    return <span className="jb-range" aria-hidden="true">{PAY_SCALE[region].ticks.map((t) => <u key={t} style={{ left: `${payAt(t, region).toFixed(1)}%` }} />)}{bar && <i style={{ left: `${bar[0].toFixed(1)}%`, width: `${bar[1].toFixed(1)}%` }} />}</span>
}

function Row({ job, region, wide, open, seen, c, onOpen }) {
    const inCart = c.inCart.has(job.key)
    const saved = c.saved.has(job.key)
    const can = job.auto_apply && c.cartOn
    const pay = payText(job.pay)
    return (
        <li className={`jb-row ${open ? 'open' : ''} ${seen ? 'seen' : ''} ${saved ? 'saved' : ''}`} data-key={job.key} onClick={(e) => { if (e.target.closest('button') || !String(window.getSelection())) onOpen(job) }}>
            <Sign field={job.field?.value} />
            <span className="jb-t"><b title={job.title}>{job.title}</b><span className="jb-sv"><Icon name="save" /><span className="vh">Saved</span></span></span>
            <span className="jb-co"><CoLogo company={job.company} slug={job.company_slug} size={18} /><span>{job.company}</span></span>
            <span className="jb-ci">{job.city?.label || job.location}</span>
            <span className="jb-mo">{MODE[job.mode]}</span>
            <span className="jb-pay num">{pay || <span className="jb-nopay">{job.closed ? 'Closed' : wide ? 'Not shown' : ''}</span>}</span>
            <Range pay={job.pay} region={region} />
            <span className="jb-age num" title={job.date_is_exact ? undefined : 'First seen by us'}>{age(job.posted_at)}</span>
            <span className="jb-m">
                {wide ? (can && <button type="button" className={`jb-add ${inCart ? 'in' : ''}`} aria-label={`${inCart ? 'Remove from' : 'Add to'} cart: ${job.title}`} onClick={(e) => { e.stopPropagation(); c.toggleCart(job) }}><Icon name={inCart ? 'check' : 'plus'} />{inCart ? 'In cart' : 'Add'}</button>)
                    : inCart ? <span className="in"><Icon name="check" /><span className="vh">In cart</span></span> : can && <><Icon name="auto" /><span className="vh">Auto Apply works</span></>}
            </span>
            {wide && <button type="button" className="jb-s" aria-pressed={saved} aria-label={`Save ${job.title}`} onClick={(e) => { e.stopPropagation(); c.toggleSave(job) }}><Icon name="save" /></button>}
            <button type="button" className="jb-go" aria-expanded={open} aria-label={`Details: ${job.title}, ${job.company}`}><Icon name="up" /></button>
        </li>
    )
}

function Head({ region }) {
    const r = PAY_SCALE[region]
    return (
        <div className="jb-th" aria-hidden="true">
            <span /><span>Job</span><span className="jb-co">Company</span><span className="jb-ci">Place</span><span className="jb-mo">Work mode</span><span className="jb-pay">Pay</span>
            <span className="jb-range num" title={r.title}>{r.ticks.map((t) => <em key={t} style={{ left: `${payAt(t, region).toFixed(1)}%` }}>{t}{r.mark}</em>)}</span>
            <span className="jb-age">Posted</span><span className="jb-m">Auto Apply</span><span /><span />
        </div>
    )
}

/** Each filter that is on, with the number of jobs without it: three small requests, only when nothing was found. */
function TakeOff({ s, scope, onDrop }) {
    const ids = [...(s.q ? ['q'] : []), ...onFilters(s), ...(s.auto_apply ? ['auto_apply'] : [])].slice(0, 4)
    return <ul>{ids.map((id) => <TakeOffOne key={id} id={id} s={s} scope={scope} onDrop={onDrop} />)}</ul>
}
function TakeOffOne({ id, s, scope, onDrop }) {
    const { data } = useJobFacets(apiFilters(clearOne(s, id), scope))
    if (data && !data.total) return null
    return <li><button type="button" onClick={() => onDrop(id)}><Icon name="x" /><span>{id === 'q' ? `Search: ${s.q}` : id === 'auto_apply' ? 'Auto Apply only' : `${filterOf(id).name}: ${labelOf(s, id)}`}</span><b className="num">{data ? count(data.total) : ''}</b></button></li>
}

export default function Jobs() {
    const [params] = useSearchParams()
    const navigate = useNavigate()
    const here = useLocation()
    const [scope, setScope] = useScope()
    const wide = useMediaQuery('(min-width: 860px)')
    const region = useMemo(() => getStored('jobs.region') || guessRegion(Intl.DateTimeFormat().resolvedOptions().timeZone), [])
    const s = useMemo(() => readState(params, region), [params, region])
    const list = useJobList(s, scope)
    const c = useCartActions()
    const [seen, setSeen] = useStored('jobs.seen', EMPTY)
    const seenSet = useMemo(() => new Set(seen), [seen])
    const [sheet, setSheet] = useState(false)
    const input = useRef(null)
    const root = useRef(null)
    const current = useRef(null)
    const cartOpen = useCartOpen()
    learnFacets(list.facets)

    const savedJobs = useMemo(() => (c.savedList.data?.jobs || EMPTY).map((j) => ({ ...j, posted_at: j.posted_at || j.saved_at, date_is_exact: true, closed: !!j.closed_at })), [c.savedList.data])
    const jobs = s.saved ? savedJobs : list.jobs
    for (const j of jobs) { if (j.field) learnFacets({ field: [j.field] }); if (j.city) learnFacets({ city: [j.city] }); if (j.company_value) learnFacets({ company: [{ value: j.company_value, label: j.company }] }) }

    // ── address ──
    const openKey = /^[a-f0-9]{16}$/.test(params.get('job') || '') ? params.get('job') : null
    const show = useCallback((next) => {
        setStored('jobs.region', next.country)
        navigate({ search: `?${writeState(next)}` })
        // keep the head in view: a new list starts at its top
        const top = root.current?.getBoundingClientRect().top + window.scrollY - 48
        if (window.scrollY > top) window.scrollTo(0, Math.max(0, top))
    }, [navigate])
    const rowOf = (key) => root.current?.querySelector(`.jb-row[data-key="${key}"]`)
    const closeBox = useCallback(() => {
        const key = openKey
        if (here.state?.box) navigate(-1)
        else { const p = new URLSearchParams(params); p.delete('job'); navigate({ search: `?${p}` }, { replace: true }) }
        requestAnimationFrame(() => requestAnimationFrame(() => { const r = rowOf(key); r?.scrollIntoView({ block: 'nearest' }); r?.querySelector('.jb-go')?.focus({ preventScroll: true }) }))
    }, [openKey, here.state, navigate, params])
    const openJob = useCallback((key) => {
        if (key === openKey) return closeBox()
        const p = new URLSearchParams(params)
        p.set('job', key)
        navigate({ search: `?${p}` }, { replace: !!openKey, state: openKey ? here.state : { box: true } })
        current.current = key
        setSeen([...getStored('jobs.seen', EMPTY).filter((k) => k !== key), key].slice(-500))
        requestAnimationFrame(() => rowOf(key)?.scrollIntoView({ block: 'nearest' }))
    }, [openKey, closeBox, params, navigate, here.state, setSeen])

    const at = jobs.findIndex((j) => j.key === (openKey || current.current))
    const step = (d) => {
        const next = jobs[at < 0 ? (d > 0 ? 0 : -1) : at + d]
        if (!next) return
        if (d > 0 && at + d >= jobs.length - 3 && list.more && !list.loading && !s.saved) list.loadMore()
        if (openKey) return openJob(next.key)
        current.current = next.key
        const r = rowOf(next.key)
        r?.querySelector('.jb-go')?.focus({ preventScroll: true })
        r?.scrollIntoView({ block: 'nearest' })
    }
    // one listener that always sees the newest state
    const keys = useRef(null)
    useEffect(() => {
        keys.current = (e) => {
            if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || e.target.matches?.('input,select,textarea') || sheet || cartOpen || document.querySelector('.nui-pop')) return
            const inList = openKey || e.target.closest?.('.jb-row')
            const job = jobs[at]
            if (e.key === 'j' || (inList && (e.key === 'ArrowDown' || (openKey && e.key === 'ArrowRight')))) { e.preventDefault(); step(1) }
            else if (e.key === 'k' || (inList && (e.key === 'ArrowUp' || (openKey && e.key === 'ArrowLeft')))) { e.preventDefault(); step(-1) }
            else if (e.key === 'a' && job) job.auto_apply && c.cartOn ? c.toggleCart(job) : toast("Auto Apply doesn't work on this site yet")
            else if (e.key === 's' && job) c.toggleSave(job)
            else if (e.key === '/' && !(openKey && !wide)) { e.preventDefault(); input.current?.focus() }
        }
    })
    useEffect(() => { const f = (e) => keys.current(e); window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f) }, [])

    const drop = (id) => show(clearOne(s, id))
    const pick = (kind, value) => {
        const base = { ...s, q: '' }
        if (kind === 'country') return show({ ...base, country: value === 'IN' || value === 'US' ? value : 'EU', city: [] })
        show({ ...base, [kind]: [value] })
    }
    const on = onFilters(s)
    const techOnly = scope === 'tech' && !s.field.length && !s.role.length && !s.company.length
    const savedCount = savedJobs.length
    const total = s.saved ? savedCount : list.total
    const error = s.saved ? c.savedList.error : list.error
    const pending = s.saved ? !!c.user && c.savedList.isPending : list.pending
    const cartCount = c.cart?.count || 0
    const notOpen = error?.status === 404
    const starting = error?.code === 'loading'
    const retry = s.saved ? c.savedList.refetch : list.retry
    useEffect(() => { if (!starting) return undefined; const t = setInterval(retry, 15_000); return () => clearInterval(t) }, [starting]) // eslint-disable-line react-hooks/exhaustive-deps

    if (notOpen) return <Page name="jobs" title="Jobs"><State title="Job search is not open yet" /></Page>
    const sorts = sortsFor(s, scope)
    return (
        <Page name="jobs" title="Jobs" className={`${cartCount ? 'jb-hascart' : ''} ${openKey ? 'jb-hasbox' : ''}`}>
            <div className="jb" ref={root}>
                <div className="jb-top">
                    <h1 className="num" aria-live="polite">{total === undefined ? (error ? 'Jobs' : <Sk w={84} h={16} />) : s.saved ? `${total} saved` : count(total)}</h1>
                    <div className="jb-reg" role="group" aria-label="Country">{REGIONS.map(([v, l]) => <button key={v} type="button" aria-pressed={!s.saved && v === s.country} onClick={() => (v !== s.country || s.saved) && show({ ...s, country: v, city: [], saved: false })}>{l}</button>)}</div>
                    {(savedCount > 0 || s.saved) && <button type="button" className="jb-savedb" aria-pressed={s.saved} onClick={() => show({ ...s, saved: !s.saved })}><Icon name="save" />{savedCount} saved</button>}
                    <span className="jb-keys"><kbd>j</kbd> <kbd>k</kbd> move, <kbd>Enter</kbd> open, <kbd>a</kbd> add, <kbd>s</kbd> save</span>
                    {!s.saved && sorts.length > 1 && <FilterButton id="sort" s={s} scope={scope} onChange={show} />}
                </div>
                <div className="jb-bar">
                    <SearchBox q={s.q} inputRef={input} onSearch={(q) => show({ ...s, q, saved: false })} onPick={pick} />
                    <div className="jb-fs">{FILTERS.filter((f) => f.bar).map((f) => <FilterButton key={f.id} id={f.id} s={s} scope={scope} facets={list.facets} onChange={show} techOnly={techOnly} onTechOff={() => setScope('all')} />)}</div>
                    <button type="button" className="jb-sheetb" aria-haspopup="dialog" aria-label={`All filters, ${on.length} on`} onClick={() => setSheet(true)}><Icon name="filter" /><span>{wide ? 'More' : 'Filters'}</span>{on.length > 0 && <b>{on.length}</b>}</button>
                    <AutoSwitch on={s.auto_apply} onChange={(v) => show({ ...s, auto_apply: v })} />
                </div>
                <div className="jb-act">
                    <button type="button" className="jb-tog" aria-pressed={s.auto_apply} onClick={() => show({ ...s, auto_apply: !s.auto_apply })}><Icon name={s.auto_apply ? 'check' : 'auto'} />Auto Apply only</button>
                    {(savedCount > 0 || s.saved) && <button type="button" className="jb-tog" aria-pressed={s.saved} onClick={() => show({ ...s, saved: !s.saved })}><Icon name={s.saved ? 'check' : 'save'} />{savedCount} saved</button>}
                    {techOnly && <button type="button" className="jb-drop jb-inbar" aria-label="Remove filter: Tech jobs" onClick={() => setScope('all')}>Tech jobs<Icon name="x" /></button>}
                    {on.map((id) => <button key={id} type="button" className={`jb-drop ${filterOf(id).bar ? 'jb-inbar' : ''} jb-d-${id}`} aria-label={`Remove filter: ${labelOf(s, id)}`} onClick={() => drop(id)}>{labelOf(s, id)}<Icon name="x" /></button>)}
                </div>

                {list.first?.did_you_mean && !s.saved && <p className="jb-mean">Did you mean <button type="button" onClick={() => show({ ...s, q: list.first.did_you_mean })}>{list.first.did_you_mean}</button></p>}
                {jobs.length > 0 && <Head region={s.country} />}
                {jobs.length > 0 && (
                    <ul className={`jb-list ${list.stale && !s.saved ? 'stale' : ''}`} aria-label="Jobs" aria-busy={list.stale}>
                        {jobs.map((j) => <Row key={j.key} job={j} region={s.country} wide={wide} c={c} open={j.key === openKey} seen={seenSet.has(j.key)} onOpen={(x) => openJob(x.key)} />)}
                        {!s.saved && list.loading && <Waiting n={4} />}
                    </ul>
                )}
                {!jobs.length && pending && !error && <ul className="jb-list" aria-label="Loading jobs" aria-busy="true"><Waiting n={wide ? 14 : 9} /></ul>}
                {!jobs.length && error && <div className="jb-none">{starting ? <State title="Jobs are loading">This takes a minute after an update. The list opens by itself.</State> : <State title="The jobs did not load" error={error} onRetry={retry} />}</div>}
                {!jobs.length && !pending && !error && (
                    <div className="jb-none">
                        {s.saved ? (c.user ? <><h2>No saved jobs</h2><p>Open a job and press the bookmark.</p></> : <><h2>Sign in to see saved jobs</h2><p><Link to={authPathFor(here)}>Sign in</Link></p></>) : (
                            <>
                                <h2>{on.length + !!s.q + s.auto_apply > 1 ? 'No job fits all of this' : 'No jobs found'}</h2>
                                {on.length + !!s.q + s.auto_apply > 0 && <><p>Take one off to see jobs:</p><TakeOff s={s} scope={scope} onDrop={drop} /><button type="button" className="jb-line-btn" onClick={() => show(clearAll(s))}>Clear all filters</button></>}
                            </>
                        )}
                    </div>
                )}
                {!s.saved && !jobs.length && list.first?.close_matches?.length > 0 && !list.stale && (
                    <ul className="jb-list jb-close" aria-label="Close matches"><li className="jb-sub">Close matches</li>{list.first.close_matches.map((j) => <Row key={j.key} job={j} region={s.country} wide={wide} c={c} open={j.key === openKey} seen={seenSet.has(j.key)} onOpen={(x) => openJob(x.key)} />)}</ul>
                )}
                {!s.saved && jobs.length > 0 && (
                    <div className="jb-end">
                        {total > 0 && <p className="num"><span className="jb-prog"><i style={{ scale: `${Math.min(1, jobs.length / total)} 1` }} /></span>{jobs.length >= total ? `All ${count(total)} shown` : `${jobs.length.toLocaleString('en-IN')} of ${count(total)} shown`}</p>}
                        {error ? <State error={error} onRetry={retry} />
                            : list.more ? <button type="button" className="jb-line-btn" disabled={list.loading} onClick={() => list.loadMore()}>{list.loading ? 'Loading' : 'Show more'}</button>
                                : list.needs === 'sign_in' ? <Link className="jb-line-btn" to={authPathFor(here)}>Sign in to see more</Link>
                                    : list.needs === 'filters' ? <p>Use the filters to see other jobs.</p> : null}
                    </div>
                )}
            </div>
            {cartCount > 0 && <button type="button" className="jb-tray" onClick={openCart}><span><Icon name="cart" /><b className="num">{count(cartCount)}</b><i>in your cart</i><u>Review</u></span></button>}
            {openKey && <JobBox jobKey={openKey} card={jobs.find((j) => j.key === openKey) || list.first?.close_matches?.find((j) => j.key === openKey)} wide={wide} onClose={closeBox} onStep={step} hasPrev={at > 0} hasNext={at >= 0 && at < jobs.length - 1} inCart={c.inCart.has(openKey)} saved={c.saved.has(openKey)} cartOn={c.cartOn} onCart={c.toggleCart} onSave={c.toggleSave} tray={cartCount > 0} />}
            {sheet && <FilterSheet start={s} scope={scope} onClose={() => setSheet(false)} onApply={(d) => { setSheet(false); show({ ...d, saved: false }) }} />}
        </Page>
    )
}

const Waiting = ({ n }) => Array.from({ length: n }, (_, i) => <li key={i} className="jb-sk" aria-hidden="true"><i /><i style={{ width: `${62 + (i * 17) % 34}%` }} /><i /></li>)
