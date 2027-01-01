// One company of the list. It opens in place: for each position its jobs and the people who hire for it.
import { useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useJobSearch } from '../../../lib/useJobs'
import { useLeadContacts, useLeadQuota, useOpenedLead, useRevealLead } from '../../../lib/useLeads'
import { CoLogo, errorText, Icon, Sk, toast } from '../../kit'
import { payText, posted } from '../jobs/format'
import { Sign } from '../jobs/Sign'
import { apiFilters, dateText, jobFields, jobsLink, kinds, mailto, payRows, plural, positions, REGIONS, resetTime, signField } from './model'

const FIRST = 4

async function copy(text) {
    let ok = false
    try { await navigator.clipboard.writeText(text); ok = true } catch { /* not allowed here */ }
    toast(ok ? 'Address copied' : 'Copy is blocked here. Press and hold the address to copy it.')
}

function Contact({ user, c, company, job, me }) {
    const one = useOpenedLead(user, c.id)
    const quota = useLeadQuota(user)
    const { mutate, isPending } = useRevealLead(user)
    const ref = useRef(null)
    const show = () => mutate(c.id, {
        onSuccess: () => requestAnimationFrame(() => ref.current?.querySelector('[data-first]')?.focus({ preventScroll: true })),
        onError: (e) => toast(e.code === 'daily_limit' ? `No addresses left today. More at ${resetTime()}.` : errorText(e)),
    })
    const name = one?.name || c.name || c.title || c.type_label
    const sub = [c.name ? c.title || c.type_label : null, c.fields_basis === 'contact' && c.shared ? c.fields.map((f) => f.label).join(', ') : null, c.country_basis === 'company' && !c.shared ? 'country not confirmed' : null].filter(Boolean).join(' · ')
    const some = c.has_email || c.has_linkedin
    const linkedin = /^https:\/\/([a-z]+\.)?linkedin\.com\//i.test(one?.linkedin_url || '') ? one.linkedin_url : null
    const noneLeft = quota?.remaining === 0 && !c.revealed
    return (
        <li className="ct-con" ref={ref}>
            <Icon name={c.shared ? 'mail' : 'profile'} />
            <div>
                <p><b>{name}</b>{sub && <span>{sub}</span>}</p>
                <p className={`ct-ad ${one?.email ? 'new' : 'off'}`}>
                    {one ? one.email || (linkedin ? 'LinkedIn profile only' : 'No address found') : c.email_hint ? <><span className="vh">Address hidden</span><span aria-hidden="true">{c.email_hint}</span></> : c.has_linkedin ? 'LinkedIn profile only' : 'No address found'}
                </p>
                <p className="ct-src">{c.source_label}{c.seen_at && `, ${dateText(c.seen_at)}`}</p>
            </div>
            {one ? (
                <span className="ct-acts">
                    {one.email && <button type="button" data-first="" className="ct-ib" aria-label={`Copy ${one.email}`} onClick={() => copy(one.email)}><Icon name="copy" /><span>Copy</span></button>}
                    {one.email && <a className="ct-ib" href={mailto({ email: one.email, name: one.name, company, job, me })} aria-label={`Email ${name}`}><Icon name="mail" /><span>Email</span></a>}
                    {linkedin && <a className="ct-ib" data-first={one.email ? undefined : ''} href={linkedin} target="_blank" rel="noopener noreferrer" aria-label={`LinkedIn profile of ${name}`}><Icon name="out" /><span>LinkedIn</span></a>}
                </span>
            ) : some && <button type="button" className="ct-show" disabled={noneLeft || isPending} aria-label={`${c.revealed ? 'Show again' : 'Show'}: ${name}, ${company}`} onClick={show}>{c.revealed ? 'Show again' : 'Show'}</button>}
        </li>
    )
}

/** A person who hires for several positions is written out once; later positions only name them. */
function Again({ user, c }) {
    const one = useOpenedLead(user, c.id)
    return <li className="ct-con same"><Icon name="profile" /><p><b>{one?.name || c.name || c.title || c.type_label}</b><span>same as above</span></p></li>
}

function Job({ job, label, sign, company, country, cart }) {
    const pay = payText(job.pay)
    const when = posted(job)
    const inCart = cart.inCart.has(job.key)
    return (
        <li className="ct-job">
            {sign ? <Sign field={job.field?.value} /> : <span />}
            <Link to={jobsLink(company.slug, country, job)} title={job.title}>{label}</Link>
            <span className="ct-jc">{job.city?.label || job.location || ''}</span>
            <span className={`ct-jp num ${pay ? '' : 'ct-nopay'}`}>{pay || 'Pay not shown'}</span>
            <span className={`ct-ja num ${when.words ? 'words' : ''}`}>{when.short}</span>
            {job.auto_apply && cart.cartOn
                ? <button type="button" className={`ct-add ${inCart ? 'in' : ''}`} aria-pressed={inCart} aria-label={inCart ? `${job.title} is in the cart. Remove` : `Add ${job.title} to the Auto Apply cart`} onClick={() => cart.toggleCart(job)}><Icon name={inCart ? 'check' : 'plus'} />{inCart ? 'Added' : 'Add'}</button>
                : <span className="ct-add" />}
        </li>
    )
}

/** Each figure stands next to the words that say where it comes from, so an estimate never looks like a stated one. */
function Pay({ rows, where }) {
    const [all, setAll] = useState(false)
    if (!rows.length) return null
    const see = all || rows.length <= FIRST + 1 ? rows : rows.slice(0, FIRST)
    return (
        <section className="ct-pay">
            <div className="ct-ph"><h3>Pay a year</h3></div>
            <ul>{see.map((p) => <li key={`${p.field}:${p.country}`} className={p.guess ? 'guess' : ''}><Sign field={signField(p.field)} /><span>{p.field_label}{where && `, ${REGIONS.find(([v]) => v === p.country)?.[1] || p.country}`}</span><b className="num">{p.text}</b><small className="num">{p.label}</small></li>)}</ul>
            {see.length < rows.length && <button type="button" className="ct-more" onClick={() => setAll(true)}>Show pay for all {rows.length}<Icon name="down" /></button>}
        </section>
    )
}

function Panel({ id, user, row, s, cart, me }) {
    const { company } = row
    const [all, setAll] = useState(false)
    const f = apiFilters(s)
    const list = useLeadContacts(user, { company_slug: company.slug, country: f.country, field: f.field, role: f.role, type: f.type })
    const fields = s.field ? jobFields(s.field) : []
    const ask = row.open_jobs > 0 && (!s.field || fields.length > 0)
    const search = useJobSearch({ company: company.slug, country: f.country, field: fields }, 'newest', { enabled: ask })
    if (list.isPending || (ask && search.isPending)) return <div className="ct-panel" id={id} role="region" aria-label={company.name} aria-busy="true"><span className="vh">Loading</span>{[60, 42, 52].map((w) => <div key={w} className="ct-wait"><Sk w={`${w}%`} /></div>)}</div>
    if (list.error) return <div className="ct-panel" id={id} role="region" aria-label={company.name}><p className="ct-stop" role="alert"><Icon name="alert" />{errorText(list.error)} <button type="button" className="ct-show" onClick={() => list.refetch()}>Try again</button></p></div>
    // an older file could answer for another company with the same word in its name
    const jobs = search.isPlaceholderData || !ask ? [] : (search.data?.pages.flatMap((p) => p.jobs) || []).filter((j) => j.company_slug === company.slug)
    const contacts = list.data.pages.flatMap((p) => p.rows)
    const { everyone, positions: pos } = positions({ jobs, contacts, hiring: row.hiring })
    const first = Math.max(FIRST, Math.min(6, pos.filter((p) => p.who.length).length))
    const see = all || pos.length <= first + 1 ? pos : pos.slice(0, first)
    const box = everyone.some((c) => c.shared)
    const seen = new Set()
    const once = (c, job) => { const again = seen.has(c.id); seen.add(c.id); return again ? <Again key={c.id} user={user} c={c} /> : <Contact key={c.id} user={user} c={c} company={company.name} job={job} me={me} /> }
    const more = jobs.length > 0 && !!search.data?.pages.at(-1)?.next
    return (
        <div className="ct-panel" id={id} role="region" aria-label={company.name}>
            <section className="ct-pos ct-all">
                <div className="ct-ph"><h3>All positions</h3>{!row.open_jobs && <span>No open jobs now</span>}</div>
                {everyone.length ? <ul className="ct-who" aria-label="Contacts for all positions">{everyone.map((c) => once(c, jobs[0]?.title))}</ul> : <p className="ct-nc">No shared mailbox found yet</p>}
            </section>
            <Pay rows={payRows(row.pay, row.hiring, payText)} where={s.country === 'ALL'} />
            {see.map((p) => (
                <section key={p.key} className={`ct-pos ${p.who.length ? '' : 'alone'}`}>
                    {p.jobs.length === 1 ? <ul><Job job={p.jobs[0]} label={p.jobs[0].title} sign company={company} country={s.country} cart={cart} /></ul> : (
                        <ul>
                            <li className="ct-ph"><Sign field={p.field} /><h3>{p.title}</h3><span className="num">{p.jobs.length ? plural(p.jobs.length, 'job') : p.n ? plural(p.n, 'open job') : 'No open jobs now'}</span></li>
                            {p.jobs.map((j) => <Job key={j.key} job={j} label={j.title} company={company} country={s.country} cart={cart} />)}
                        </ul>
                    )}
                    {p.who.length ? <ul className="ct-who" aria-label={`Hires for ${p.title}`}>{p.who.map((c) => once(c, p.jobs[0]?.title))}</ul> : box ? <p className="ct-nc ct-up">No named person yet. Use the shared mailbox.</p> : null}
                </section>
            ))}
            {see.length < pos.length && <button type="button" className="ct-more" onClick={() => setAll(true)}>Show all positions<Icon name="down" /></button>}
            {list.hasNextPage && <button type="button" className="ct-more" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Show more contacts<Icon name="down" /></button>}
            {more && <Link className="ct-more" to={jobsLink(company.slug, s.country)}>See all jobs at this company<Icon name="right" /></Link>}
        </div>
    )
}

export function Company({ user, row, s, open, onToggle, cart, me }) {
    const id = useId()
    const { company, hiring, open_jobs: jobs, contacts } = row
    const names = hiring.map((h) => h.label)
    return (
        <li className={`ct-item ${open ? 'open' : ''}`}>
            {/* the whole row is a larger target for the button in it */}
            <div className="ct-row" onClick={(e) => { if (!e.target.closest('button') && !window.getSelection()?.toString()) onToggle() }}>
                <CoLogo company={company.name} slug={company.slug} logo={company.logo} domain={company.domain} size={30} />
                <h2 className="ct-nm" title={company.name}>{company.name}</h2>
                <span className="ct-for" title={names.join(', ')}>{hiring[0] && <><Sign field={signField(hiring[0].id)} /><span>{names.slice(0, 2).join(', ')}</span>{names.length > 2 && <small className="num">+{names.length - 2}</small>}</>}</span>
                <span className="ct-kind">{kinds(row)}</span>
                <span className={`ct-j num ${jobs ? '' : 'z'}`}><b>{jobs.toLocaleString('en-IN')}</b><span className="ct-w"> {jobs === 1 ? 'job' : 'jobs'}</span></span>
                <span className="ct-p num"><b>{contacts.toLocaleString('en-IN')}</b><span className="ct-w"> {contacts === 1 ? 'contact' : 'contacts'}</span></span>
                <button type="button" className="ct-go" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={`Jobs and contacts at ${company.name}`} onClick={onToggle}><Icon name="down" /></button>
            </div>
            {open && <Panel id={id} user={user} row={row} s={s} cart={cart} me={me} />}
        </li>
    )
}
