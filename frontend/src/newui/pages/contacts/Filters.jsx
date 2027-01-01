// The choices of one filter, the desktop button with its pop-up, and the sheet for phones.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLeadCompanies, useLeadFacets } from '../../../lib/useLeads'
import { Icon, Layer, Popover, Sk } from '../../kit'
import { Sign } from '../jobs/Sign'
import { apiFilters, FIELDS, FILTERS, hits, labelOf, plural, ROLES, signField, TYPES, ZERO } from './model'

const FIND = { field: 'Find a profession', role: 'Find a role' }
const MANY = 60

function Options({ id, s, facets, name, onChange }) {
    const [find, setFind] = useState('')
    const n = new Map(facets?.[id]?.map((o) => [o.id, o.n]))
    let list = id === 'role' ? ROLES.map((r) => [r, r]) : Object.entries(id === 'field' ? FIELDS : TYPES)
    if (id === 'field') list = [...list].sort((a, b) => (n.get(b[0]) || 0) - (n.get(a[0]) || 0))
    if (id === 'role' && s.role) list = [[s.role, s.role], ...list.filter(([v]) => v !== s.role)]
    if (find.trim()) list = list.filter(([, l]) => hits(l, find))
    const cut = list.length > MANY
    if (id !== 'role' && !facets) return <div className="ct-opts">{[70, 50, 62, 44].map((w) => <div key={w} className="ct-opt"><Sk w={`${w}%`} /></div>)}</div>
    return (
        <>
            {FIND[id] && <div className="ct-find"><Icon name="search" /><input data-focus="" type="text" autoComplete="off" aria-label={FIND[id]} placeholder={FIND[id]} value={find} onChange={(e) => setFind(e.target.value)} /></div>}
            <div className="ct-opts" role="radiogroup" aria-label={FILTERS.find(([x]) => x === id)[1]}>
                {!find.trim() && <label className="ct-opt"><input type="radio" name={name} checked={!s[id]} onChange={() => onChange({ ...s, [id]: '' })} /><span>Any</span>{id !== 'role' && <small>Contacts</small>}</label>}
                {list.slice(0, MANY).map(([v, l]) => (
                    <label key={v} className={`ct-opt ${id !== 'role' && !n.get(v) && s[id] !== v ? 'zero' : ''}`}>
                        <input type="radio" name={name} checked={s[id] === v} onChange={() => onChange({ ...s, [id]: v })} />
                        {id === 'field' && <Sign field={signField(v)} />}
                        <span>{l}</span>{id !== 'role' && <b className="num">{(n.get(v) || 0).toLocaleString('en-IN')}</b>}
                    </label>
                ))}
                {!list.length && <p className="ct-nof">Nothing by that name here.</p>}
                {cut && <p className="ct-nof">Type to see more.</p>}
            </div>
        </>
    )
}

export function FilterButton({ id, name, s, facets, onChange }) {
    const ref = useRef(null)
    const [open, setOpen] = useState(false)
    const close = useCallback(() => setOpen(false), [])
    // the pop-up is still hidden when it asks for focus itself
    useEffect(() => { if (open) { const f = requestAnimationFrame(() => document.querySelector('.ct-pop [data-focus], .ct-pop input')?.focus()); return () => cancelAnimationFrame(f) } }, [open])
    const on = labelOf(s, id)
    return (
        <span className={`ct-fslot ${on ? 'on' : ''}`}>
            <button ref={ref} type="button" className="ct-fb" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>{on && <span className="vh">{name}: </span>}<span>{on || name}</span>{!on && <Icon name="down" />}</button>
            {on && <button type="button" className="ct-fx" aria-label={`Remove filter: ${on}`} onClick={() => { onChange({ ...s, [id]: '' }); ref.current?.focus() }}><Icon name="x" /></button>}
            {open && <Popover anchor={ref} label={name} onClose={close} className="ct-pop"><Options id={id} s={s} facets={facets} name={`ctp-${id}`} onChange={(next) => { onChange(next); close() }} /></Popover>}
        </span>
    )
}

/** Nothing changes on the page until "Show". */
export function FilterSheet({ user, start, onApply, onClose }) {
    const [d, setD] = useState(start)
    const [at, setAt] = useState(() => FILTERS.find(([id]) => start[id])?.[0] || 'field')
    const { data: facets } = useLeadFacets(user, apiFilters(d))
    const found = useLeadCompanies(user, apiFilters(d), d.sort)
    const n = found.isPlaceholderData ? undefined : found.data?.pages[0].total
    const move = (e) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
        if (!step) return
        e.preventDefault()
        const i = (FILTERS.findIndex(([id]) => id === at) + step + FILTERS.length) % FILTERS.length
        setAt(FILTERS[i][0])
        e.currentTarget.children[i].focus()
    }
    return (
        <Layer label="Filters" className="ct-sheet" onClose={onClose}>
            <header>
                <h2>Filters</h2>
                {FILTERS.some(([id]) => d[id]) && <button type="button" onClick={() => setD({ ...d, field: ZERO.field, role: ZERO.role, type: ZERO.type })}>Clear</button>}
                <button type="button" className="ct-x" data-close="" aria-label="Close without applying"><Icon name="x" /></button>
            </header>
            <div className="ct-two">
                <div className="ct-names" role="tablist" aria-label="Filter names" aria-orientation="vertical" onKeyDown={move}>
                    {FILTERS.map(([id, name]) => <button key={id} type="button" role="tab" id={`ct-tab-${id}`} aria-controls="ct-pane" aria-selected={id === at} tabIndex={id === at ? 0 : -1} onClick={() => setAt(id)}>{name}{labelOf(d, id) && <small>{labelOf(d, id)}</small>}</button>)}
                </div>
                <div className="ct-pane" role="tabpanel" id="ct-pane" aria-labelledby={`ct-tab-${at}`} key={at}><Options id={at} s={d} facets={facets} name="cts" onChange={setD} /></div>
            </div>
            <footer><button type="button" className="ct-main num" disabled={n === 0} onClick={() => onApply(d)}>{n === undefined ? 'Show companies' : n ? `Show ${plural(n, 'company', 'companies')}` : 'No companies fit'}</button></footer>
        </Layer>
    )
}
