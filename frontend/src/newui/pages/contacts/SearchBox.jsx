// One box for a company, a role or a profession. The list says what each choice does.
import { useEffect, useRef, useState } from 'react'
import { useLeadFacets } from '../../../lib/useLeads'
import { Icon } from '../../kit'
import { apiFilters, choose, suggestions } from './model'

export function SearchBox({ user, s, onChange }) {
    const [text, setText] = useState(s.company)
    const [was, setWas] = useState(s.company)
    const [open, setOpen] = useState(false)
    const [at, setAt] = useState(-1)
    const [rested, setRested] = useState('')
    const input = useRef(null)
    if (was !== s.company) { setWas(s.company); setText(s.company) } // changed from outside: back button, "Clear everything"
    const q = text.trim()
    useEffect(() => { const t = setTimeout(() => setRested(q), 250); return () => clearTimeout(t) }, [q])
    const find = useLeadFacets(user, apiFilters({ ...s, at: '', company: rested }), { enabled: open && rested.length >= 2 })
    const list = open ? suggestions(q, rested === q && !find.isPlaceholderData ? find.data?.company : []) : []
    const take = (o) => { setOpen(false); setAt(-1); const next = choose(s, o); setText(next.company); onChange(next) }
    const key = (e) => {
        const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]
        if (d && q) { e.preventDefault(); setOpen(true); setAt((i) => (list.length ? (i + d + list.length + (i < 0 && d < 0 ? 1 : 0)) % list.length : 0)) }
        if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); setAt(-1) }
        if (e.key === 'Enter') {
            e.preventDefault()
            if (!q) return s.company && onChange({ ...s, company: '', at: '' })
            take(list[at] || suggestions(q).find((o) => o.label.toLowerCase() === q.toLowerCase()) || { kind: 'company', v: q })
        }
    }
    return (
        <div className={`ct-q ${text ? 'has' : ''}`} role="search">
            <Icon name="search" />
            <input ref={input} type="text" inputMode="search" enterKeyHint="search" autoComplete="off" maxLength={80} role="combobox" aria-expanded={list.length > 0} aria-controls="ct-sug" aria-autocomplete="list" aria-activedescendant={list[at] ? `ct-sug-${at}` : undefined}
                aria-label="Company, role or profession" placeholder="Company or role" value={text} onChange={(e) => { setText(e.target.value); setOpen(true); setAt(-1) }} onKeyDown={key} onBlur={() => { setOpen(false); setAt(-1) }} />
            <button type="button" aria-label="Clear search" onClick={() => { setText(''); input.current?.focus(); if (s.company) onChange({ ...s, company: '', at: '' }) }}><Icon name="x" /></button>
            <ul id="ct-sug" role="listbox" aria-label="Suggestions" hidden={!list.length} onMouseDown={(e) => e.preventDefault()}>
                {list.map((o, i) => <li key={`${o.kind}:${o.v}`} id={`ct-sug-${i}`} role="option" aria-selected={i === at} onClick={() => take(o)}><span>{o.label}</span><small>{o.note}</small></li>)}
            </ul>
        </div>
    )
}
