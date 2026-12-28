import { useDeferredValue, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { SearchInput } from '../ui'
import { useMediaQuery } from '../../lib/useMediaQuery'
import { MIN_SAMPLE, count, filterRoles, money, percent, rolePath, signed } from '../../../lib/marketMath.js'

const PAGE = 50
const SORTS = [['open', 'Open jobs'], ['change', 'Change'], ['pay', 'Middle pay'], ['remote', 'Remote share'], ['name', 'Name']]
const COLS = [['name', 'Role'], ['open', 'Open jobs'], ['change', 'Change'], ['pay', 'Middle pay'], ['remote', 'Remote']]

/** Searchable, sortable list of roles: a table on wide screens, rows on phones. 50 at a time, so 500 stay quick. */
export default function RoleList({ roles, fields, base, search, country, note }) {
    const wide = useMediaQuery('(min-width: 768px)')
    const [q, setQ] = useState('')
    const [field, setField] = useState('')
    const [sort, setSort] = useState('open')
    const [dir, setDir] = useState('desc')
    const [shown, setShown] = useState(PAGE)
    const query = useDeferredValue(q)
    // a percent from a handful of jobs says nothing, so small roles show a dash
    const sized = useMemo(() => roles.map((r) => (r.open >= MIN_SAMPLE ? r : { ...r, change30: null, remote_share: null })), [roles])
    const list = useMemo(() => filterRoles(sized, { q: query, field, sort, dir }), [sized, query, field, sort, dir])
    const sortBy = (k) => { setDir(k === sort ? (dir === 'asc' ? 'desc' : 'asc') : k === 'name' ? 'asc' : 'desc'); setSort(k) }
    const pay = (r) => money(r.pay_p50, r.pay_cur) || '–'
    const change = (r) => signed(r.change30) || '–'
    const remote = (r) => percent(r.remote_share) || '–'
    const to = (r) => `${rolePath(base, r.role)}${search}`
    return (
        <>
            <div className="mk-filters">
                <SearchInput label="Search roles" placeholder="Search roles" value={q} onChange={(v) => { setQ(v); setShown(PAGE) }} />
                <label><span className="sys-sr">Field</span>
                    <select value={field} onChange={(e) => { setField(e.target.value); setShown(PAGE) }}>
                        <option value="">All fields</option>
                        {fields.map((f) => <option key={f.role} value={f.field}>{f.label}</option>)}
                    </select>
                </label>
                {!wide && (
                    <label><span className="sys-sr">Sort by</span>
                        <select value={sort} onChange={(e) => { setSort(e.target.value); setDir(e.target.value === 'name' ? 'asc' : 'desc') }}>
                            {SORTS.map(([k, t]) => <option key={k} value={k}>Sort: {t}</option>)}
                        </select>
                    </label>
                )}
            </div>
            <p className="mk-note" role="status">{count(list.length, country)} {list.length === 1 ? 'role' : 'roles'}. A dash means not known. {note}</p>
            {!list.length ? <p className="mk-note">No role matches. Try fewer words.</p> : wide ? (
                <table className="mk-table is-roles">
                    <caption className="sys-sr">Roles. Choose a column heading to sort.</caption>
                    <thead><tr>{COLS.map(([k, t], i) => <th key={k} scope="col" className={i ? 'is-num' : undefined} aria-sort={sort === k ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                        <button type="button" onClick={() => sortBy(k)}>{t}<span aria-hidden="true">{sort === k ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}</span></button></th>)}</tr></thead>
                    <tbody>{list.slice(0, shown).map((r) => <tr key={r.role}><th scope="row"><Link to={to(r)}>{r.label}</Link></th><td className="is-num">{count(r.open, country)}</td><td className="is-num">{change(r)}</td><td className="is-num">{pay(r)}</td><td className="is-num">{remote(r)}</td></tr>)}</tbody>
                </table>
            ) : (
                <ul className="mk-rows">{list.slice(0, shown).map((r) => (
                    <li key={r.role}><Link to={to(r)}>
                        <span><b>{r.label}</b><small>Change {change(r)} · Pay {pay(r)} · Remote {remote(r)}</small></span>
                        <span className="mk-num">{count(r.open, country)}<small>open</small></span>
                    </Link></li>
                ))}</ul>
            )}
            {list.length > shown && <button type="button" className="mk-btn is-line" onClick={() => setShown(shown + PAGE)}>Show more roles</button>}
        </>
    )
}
