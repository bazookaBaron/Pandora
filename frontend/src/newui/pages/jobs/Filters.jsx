// The options of one filter, the desktop pop-up around them, and the sheet with all filters.
import { useEffect, useRef, useState } from 'react'
import { useJobFacetFind, useJobFacets } from '../../../lib/useJobs'
import { Icon, Layer, Popover, Sk } from '../../kit'
import { count, fromSlug, LEVEL, MODE } from './format'
import { Sign } from './Sign'
import { apiFilters, clearOne, FILTERS, filterOf, isOn, sortOf, sortsFor, TECH_FIELDS, toggleValue } from './state'

const names = new Map() // 'city:pune-in' -> 'Pune', from every answer that named it
const nice = (id, v, label) => (v === 'none' ? 'Not stated' : id === 'mode' ? MODE[v] || label : id === 'level' ? LEVEL[v] || label : label)
export const learn = (id, v, label) => { if (v && label) names.set(`${id}:${v}`, label) }
export function learnFacets(facets) { for (const [id, list] of Object.entries(facets || {})) for (const o of list) learn(id, o.value, nice(id, o.value, o.label)) }
/** "Pune", "Pune +2", "Last 3 days" */
export function labelOf(s, id) {
    if (id === 'pay') return 'Shows pay'
    if (id === 'posted') return { '24h': 'Last 24 hours', '3d': 'Last 3 days', '7d': 'Last 7 days' }[s.posted]
    const [v, ...more] = s[id]
    return (names.get(`${id}:${v}`) || nice(id, v, fromSlug(v))) + (more.length ? ` +${more.length}` : '')
}

const useRested = (v, ms) => { const [r, set] = useState(v); useEffect(() => { const t = setTimeout(() => set(v), ms); return () => clearTimeout(t) }, [v, ms]); return r }

export function Options({ id, s, scope, facets, onChange, name }) {
    const [find, setFind] = useState('')
    const f = id === 'sort' ? null : filterOf(id)
    const rested = useRested(find, 150)
    const api = apiFilters(s, scope)
    const found = useJobFacetFind(api, f?.find && id !== 'field' ? id : null, rested)
    if (id === 'sort') {
        const now = sortOf(s, scope)
        return <div className="jb-opts" role="radiogroup" aria-label="Sort">{sortsFor(s, scope).map(([v, l]) => <label key={v} className="jb-opt"><input type="radio" name={name} checked={v === now} onChange={() => onChange({ ...s, sort: v })} /><span>{l}</span></label>)}</div>
    }
    const base = facets?.[id]
    learnFacets(found.data?.facets)
    const typed = find.trim().toLowerCase()
    let list = typed && id !== 'field' ? found.data?.facets?.[id] : base
    if (id === 'field') list = list?.filter((o) => (scope !== 'tech' || TECH_FIELDS.includes(o.value)) && (!typed || ` ${o.label}`.toLowerCase().includes(` ${typed}`)))
    if (id === 'pay') list = base && [{ value: '', label: 'Any' }, { value: '1', label: 'Only jobs that show pay', count: base[0]?.count || 0 }]
    if (id === 'posted') list = list?.map((o) => (o.value === 'any' ? { ...o, value: '' } : o))
    const chosen = (v) => (f.multi ? s[id].includes(v) : id === 'pay' ? s.pay === (v === '1') : s[id] === v)
    if (f.multi && list && !typed) {
        // chosen ones on top, also when the other filters leave no job for them
        const have = new Map(list.map((o) => [o.value, o]))
        list = [...s[id].map((v) => have.get(v) || { value: v, label: names.get(`${id}:${v}`) || fromSlug(v), count: 0 }), ...list.filter((o) => !s[id].includes(o.value))]
    }
    return (
        <>
            {f.find && <div className="jb-find"><Icon name="search" /><input data-focus="" type="text" aria-label={f.find} placeholder={f.find} value={find} onChange={(e) => setFind(e.target.value)} /></div>}
            <div className="jb-opts" role={f.multi ? 'group' : 'radiogroup'} aria-label={f.name}>
                {list?.map((o) => (
                    <label key={o.value} className={`jb-opt ${o.count === 0 && !chosen(o.value) ? 'zero' : ''}`}>
                        <input type={f.multi ? 'checkbox' : 'radio'} name={name} checked={chosen(o.value)} onChange={() => { learn(id, o.value, nice(id, o.value, o.label)); onChange(toggleValue(s, id, o.value)) }} />
                        {id === 'field' && <Sign field={o.value} />}
                        <span>{nice(id, o.value, o.label)}</span>{o.count !== undefined && <b className="num">{o.count.toLocaleString('en-IN')}</b>}
                    </label>
                ))}
                {list && !list.length && <p className="jb-nof">Nothing by that name here.</p>}
                {!list && [70, 50, 62, 44].map((w) => <div key={w} className="jb-opt"><Sk w={`${w}%`} /></div>)}
            </div>
        </>
    )
}

/** One button of the desktop bar with its pop-up; id is a filter or 'sort'. */
export function FilterButton({ id, s, scope, facets, onChange, techOnly, onTechOff }) {
    const ref = useRef(null)
    const [open, setOpen] = useState(false)
    const close = useRef(() => setOpen(false)).current
    const on = id !== 'sort' && isOn(s, id)
    const tech = id === 'field' && !on && techOnly
    const name = id === 'sort' ? 'Sort' : filterOf(id).name
    const label = id === 'sort' ? sortsFor(s, scope).find(([v]) => v === sortOf(s, scope))[1] : on ? labelOf(s, id) : tech ? 'Tech jobs' : name
    return (
        <span className={`jb-fslot jb-f-${id}`}>
            <button ref={ref} type="button" className={`jb-fb ${on || tech ? 'on' : ''}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>{(on || tech) && <span className="vh">{name}: </span>}<span>{label}</span>{!on && !tech && <Icon name="down" />}</button>
            {(on || tech) && <button type="button" className="jb-fx" aria-label={`Remove filter: ${label}`} onClick={() => { (tech ? onTechOff() : onChange(clearOne(s, id))); ref.current?.focus() }}><Icon name="x" /></button>}
            {open && <Popover anchor={ref} label={name} onClose={close} align={id === 'sort' ? 'right' : 'left'} className={`jb-pop jb-pop-${id}`}><Options id={id} s={s} scope={scope} facets={facets} name={`jbp-${id}`} onChange={onChange} /></Popover>}
        </span>
    )
}

/** All filters: names on the left, options on the right. Nothing changes on the page until "Show". */
export function FilterSheet({ start, scope, onApply, onClose }) {
    const [d, setD] = useState(start)
    const [at, setAt] = useState(() => FILTERS.find((f) => isOn(start, f.id))?.id || 'field')
    const { data, isPlaceholderData } = useJobFacets(apiFilters(d, scope))
    learnFacets(data?.facets)
    const ids = [...FILTERS.map((f) => f.id), ...(sortsFor(d, scope).length > 1 ? ['sort'] : [])]
    const any = FILTERS.some((f) => isOn(d, f.id)) || d.auto_apply
    const n = data?.total
    const move = (e) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
        if (!step) return
        e.preventDefault()
        const i = (ids.indexOf(at) + step + ids.length) % ids.length
        setAt(ids[i])
        e.currentTarget.children[i].focus()
    }
    return (
        <Layer label="Filters" className="jb-sheet" onClose={onClose}>
            <header>
                <h2>Filters</h2>
                {any && <button type="button" onClick={() => setD((x) => ({ ...FILTERS.reduce((y, f) => clearOne(y, f.id), x), auto_apply: false }))}>Clear all</button>}
                <button type="button" className="jb-x" data-close="" aria-label="Close without applying"><Icon name="x" /></button>
            </header>
            <div className="jb-two">
                <div className="jb-names" role="tablist" aria-label="Filter names" aria-orientation="vertical" onKeyDown={move}>
                    {ids.map((id) => (
                        <button key={id} type="button" role="tab" id={`jb-tab-${id}`} aria-controls="jb-pane" aria-selected={id === at} tabIndex={id === at ? 0 : -1} onClick={() => setAt(id)}>
                            {id === 'sort' ? 'Sort' : filterOf(id).name}{id !== 'sort' && isOn(d, id) && <small>{labelOf(d, id)}</small>}
                        </button>
                    ))}
                </div>
                <div className="jb-pane" role="tabpanel" id="jb-pane" aria-labelledby={`jb-tab-${at}`} key={at}><Options id={at} s={d} scope={scope} facets={data?.facets} name="jbs" onChange={setD} /></div>
            </div>
            <footer>
                <AutoSwitch on={d.auto_apply} onChange={(v) => setD({ ...d, auto_apply: v })} />
                <button type="button" className="jb-main num" disabled={n === 0} onClick={() => onApply(d)}>{n === undefined || isPlaceholderData ? 'Show jobs' : n ? `Show ${count(n)}` : 'No jobs fit'}</button>
            </footer>
        </Layer>
    )
}

export const AutoSwitch = ({ on, onChange }) => <button type="button" className="jb-sw" role="switch" aria-checked={on} onClick={() => onChange(!on)}><i />Auto Apply only</button>
