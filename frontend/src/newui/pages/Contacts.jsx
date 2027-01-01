// Hiring contacts, one row per company (demo: design/v3/pages/contacts.js). Filters live in the address; the parts are in pages/contacts/.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { authPathFor } from '../../lib/returnTo'
import { useLeadCompanies, useLeadFacets, useLeadQuota } from '../../lib/useLeads'
import { getStored, Icon, Page, setStored, Sk, State } from '../kit'
import { Company } from './contacts/Company'
import { FilterButton, FilterSheet } from './contacts/Filters'
import { apiFilters, FILTERS, isNarrow, labelOf, plural, readState, REGIONS, resetTime, SORTS, writeState, ZERO } from './contacts/model'
import { SearchBox } from './contacts/SearchBox'
import { guessRegion } from './jobs/state'
import { useCartActions } from './jobs/useCartActions'
import './Contacts.css'

const companies = (n) => plural(n, 'company', 'companies')
const clearOf = (id) => (id === 'company' ? { company: '', at: '' } : { [id]: ZERO[id] })

function Skeleton() {
    return <ul className="ct-list" aria-busy="true" aria-label="Loading companies">{Array.from({ length: 10 }, (_, i) => <li key={i} className="ct-sk"><Sk w={30} h={30} /><Sk w={`${34 + (i * 17) % 30}%`} /><Sk w={56} /></li>)}</ul>
}

function Nothing({ s, go }) {
    const on = [...(s.company ? [['company', `“${s.company}”`]] : []), ...FILTERS.filter(([id]) => s[id]).map(([id]) => [id, labelOf(s, id)])]
    const where = s.country === 'ALL' ? '' : ` in ${REGIONS.find(([v]) => v === s.country)[1]}`
    return (
        <div className="ct-none">
            <h2>{isNarrow(s) ? `No company fits${where}` : `No contacts${where} yet`}</h2>
            <ul>
                {s.company && !s.at && <li><button type="button" onClick={() => go({ ...s, company: '', role: s.company })}>Look for the role “{s.company}”</button></li>}
                {on.map(([id, l]) => <li key={id}><button type="button" onClick={() => go({ ...s, ...clearOf(id) })}>Remove {l}</button></li>)}
                {s.open && <li><button type="button" onClick={() => go({ ...s, open: false })}>Include companies with no open jobs</button></li>}
                {s.country !== 'ALL' && <li><button type="button" onClick={() => go({ ...s, country: 'ALL' })}>Look in all countries</button></li>}
                {isNarrow(s) && <li><button type="button" onClick={() => go({ ...s, ...ZERO })}>Clear everything</button></li>}
            </ul>
        </div>
    )
}

function List({ user, me }) {
    const [params, setParams] = useSearchParams()
    const region = useMemo(() => getStored('jobs.region') || guessRegion(Intl.DateTimeFormat().resolvedOptions().timeZone), [])
    const s = useMemo(() => readState(params, region), [params, region])
    const [open, setOpen] = useState(() => new Set())
    const [sheet, setSheet] = useState(false)
    const top = useRef(null)
    const cart = useCartActions()
    const filters = apiFilters(s)
    const list = useLeadCompanies(user, filters, s.sort)
    const { data: facets } = useLeadFacets(user, filters)
    const quota = useLeadQuota(user)
    const rows = list.data?.pages.flatMap((p) => p.rows) || []
    const total = list.data?.pages[0].total
    const go = useCallback((next) => {
        if (next.country !== 'ALL') setStored('jobs.region', next.country)
        setParams(writeState(next))
        if (window.scrollY > 0) window.scrollTo(0, 0)
    }, [setParams])
    const toggle = (slug) => setOpen((old) => { const x = new Set(old); if (!x.delete(slug)) x.add(slug); return x })
    // the one company that was searched for opens by itself
    const only = s.at && rows.length === 1 ? rows[0].company.slug : null
    useEffect(() => { if (only) setOpen((old) => new Set(old).add(only)) }, [only])

    if (list.error && !rows.length) {
        const off = ['not_enabled', 'not_ready'].includes(list.error.code)
        return <div className="ct-full">{off ? <State title="Contacts are not available yet"><Link to="/jobs">See open jobs</Link></State> : <State title="Companies did not load" error={list.error} onRetry={list.refetch} />}</div>
    }
    const n = FILTERS.filter(([id]) => s[id]).length
    const onlyBoxes = s.country === 'EU' && !s.type && facets?.type.length > 0 && facets.type.every((t) => t.id === 'shared')
    const head = (id, label, cls = '') => <button type="button" className={cls} aria-pressed={s.sort === id} onClick={() => go({ ...s, sort: id })}>{label}{s.sort === id && <Icon name="down" />}</button>
    return (
        <div className="ct" ref={top}>
            <div className="ct-top">
                <h1 className="num" role="status">{total === undefined ? 'Companies' : companies(total)}</h1>
                <div className="ct-reg" role="group" aria-label="Country">{REGIONS.map(([v, l]) => <button key={v} type="button" aria-pressed={s.country === v} onClick={() => go({ ...s, country: v })}>{l}</button>)}</div>
                <p className="ct-left num">{quota && <><b>{quota.remaining}</b> of {quota.limit} addresses left today{quota.remaining === 0 && `, more at ${resetTime()}`}</>}</p>
            </div>
            <div className="ct-bar">
                <SearchBox user={user} s={s} onChange={go} />
                <div className="ct-fs">{FILTERS.map(([id, name]) => <FilterButton key={id} id={id} name={name} s={s} facets={facets} onChange={go} />)}</div>
                <button type="button" className="ct-sw" role="switch" aria-checked={s.open} onClick={() => go({ ...s, open: !s.open })}><i />Has open jobs</button>
                <button type="button" className="ct-sheetb" aria-haspopup="dialog" onClick={() => setSheet(true)}><Icon name="filter" /><span>Filters</span>{n > 0 && <b className="num">{n}</b>}</button>
            </div>
            <div className="ct-act">
                <button type="button" className="ct-tog" aria-pressed={s.open} onClick={() => go({ ...s, open: !s.open })}>Has open jobs</button>
                {FILTERS.filter(([id]) => s[id]).map(([id]) => <button key={id} type="button" className="ct-chip" aria-label={`Remove filter: ${labelOf(s, id)}`} onClick={() => go({ ...s, [id]: '' })}>{labelOf(s, id)}<Icon name="x" /></button>)}
                <label className="ct-sort"><span className="vh">Sort by</span><select value={s.sort} onChange={(e) => go({ ...s, sort: e.target.value })}>{Object.entries(SORTS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select><Icon name="down" /></label>
            </div>
            {rows.length > 0 && <div className="ct-th"><span />{head('name', 'Company')}<span>Hiring for</span><span>Contact type</span>{head('jobs', 'Open jobs', 'ct-n')}{head('contacts', 'Contacts', 'ct-n')}<span /></div>}
            {quota?.remaining === 0 && rows.length > 0 && <p className="ct-note ct-limit"><Icon name="clock" />You have opened {quota.limit} addresses today. You can open more at {resetTime()}. The ones you opened stay free.</p>}
            {onlyBoxes && <p className="ct-note">In Europe we list shared mailboxes only, not people.</p>}
            {s.role && rows.length > 0 && <p className="ct-note">Contacts with “{s.role}” in their title, or who hire for its profession.</p>}
            {list.isPending ? <Skeleton /> : rows.length ? (
                <ul className={`ct-list ${list.isPlaceholderData ? 'old' : ''}`} aria-busy={list.isPlaceholderData || undefined}>{rows.map((r) => <Company key={r.company.slug} user={user} row={r} s={s} open={open.has(r.company.slug)} onToggle={() => toggle(r.company.slug)} cart={cart} me={me} />)}</ul>
            ) : <Nothing s={s} go={go} />}
            <div className="ct-after">
                {list.hasNextPage && !list.isPlaceholderData && <button type="button" className="nui-btn is-line" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>{list.isFetchingNextPage ? 'Loading' : 'Show more companies'}</button>}
                {rows.length > 0 && <p>Found on public pages. <Link to="/contact">Remove my address</Link></p>}
            </div>
            {sheet && <FilterSheet user={user} start={s} onApply={(d) => { setSheet(false); go(d) }} onClose={() => setSheet(false)} />}
        </div>
    )
}

export default function Contacts() {
    const { user, loading } = useAuth()
    const here = useLocation()
    return (
        <Page name="contacts" title="Hiring contacts">
            {loading ? <div className="ct"><Skeleton /></div> : user ? <List key={user.id} user={user.id} me={user.user_metadata?.full_name || ''} /> : (
                <div className="ct-full"><State title="Sign in to see hiring contacts"><p className="ct-in">Companies, their open jobs and who to write to.</p><Link className="ct-main" to={authPathFor(here)}>Sign in</Link></State></div>
            )}
        </Page>
    )
}
