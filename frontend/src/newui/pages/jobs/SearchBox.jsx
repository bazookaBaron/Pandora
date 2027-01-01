// Search field with suggestions. A suggested profession, title, company or city becomes a filter; typed text is searched as it is.
import { useEffect, useRef, useState } from 'react'
import { useJobSuggest } from '../../../lib/useJobs'
import { Icon, useStored } from '../../kit'
import { learn } from './Filters'

const KIND = { role: 'Job title', field: 'Profession', company: 'Company', city: 'City', country: 'Country' }
const NONE = []

export function SearchBox({ q, onSearch, onPick, inputRef }) {
    const [text, setText] = useState(q)
    const [rested, setRested] = useState(q)
    const [open, setOpen] = useState(false)
    const [at, setAt] = useState(-1)
    const [recent, setRecent] = useStored('jobs.recent', NONE)
    const box = useRef(null)
    const last = useRef(q)
    // the address changed by something else: Back, a removed filter
    useEffect(() => { if (q !== last.current) { last.current = q; setText(q); setRested(q) } }, [q])
    useEffect(() => { const t = setTimeout(() => setRested(text), 150); return () => clearTimeout(t) }, [text])
    useEffect(() => {
        const out = (e) => { if (!box.current?.contains(e.target)) setOpen(false) }
        document.addEventListener('pointerdown', out)
        return () => document.removeEventListener('pointerdown', out)
    }, [])
    const typed = text.trim()
    const { data } = useJobSuggest(open ? rested : '')
    const list = typed.length < 2 ? (typed ? NONE : recent.map((label) => ({ kind: 'recent', label }))) : (data?.suggestions || NONE).filter((x) => KIND[x.kind])
    const shown = open && list.length > 0

    const search = (t) => {
        const v = t.trim()
        last.current = v; setText(v); setOpen(false); setAt(-1)
        if (v.length > 1) setRecent([v, ...recent.filter((x) => x.toLowerCase() !== v.toLowerCase())].slice(0, 5))
        onSearch(v)
    }
    const choose = (x) => {
        if (x.kind === 'recent') return search(x.label)
        learn(x.kind, x.value, x.label)
        last.current = ''; setText(''); setOpen(false); setAt(-1)
        onPick(x.kind, x.value)
    }
    const key = (e) => {
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && list.length) {
            e.preventDefault()
            if (!shown) return setOpen(true)
            setAt((at + (e.key === 'ArrowDown' ? 1 : at < 0 ? 0 : -1) + list.length) % list.length)
        } else if (e.key === 'Enter') { e.preventDefault(); shown && at >= 0 ? choose(list[at]) : search(text); if (window.innerWidth < 860) e.currentTarget.blur() }
        else if (e.key === 'Escape' && shown) { e.stopPropagation(); setOpen(false) }
        else if (e.key === 'Tab') setOpen(false)
    }
    return (
        <div ref={box} className={`jb-q ${text ? 'has' : ''}`}>
            <Icon name="search" />
            <input ref={inputRef} type="text" role="combobox" aria-expanded={shown} aria-controls="jb-sug" aria-autocomplete="list" aria-activedescendant={shown && at >= 0 ? `jb-o${at}` : undefined} aria-label="Search by title, company or skill" placeholder="Title, company or skill" autoComplete="off" enterKeyHint="search" maxLength={100} value={text} onFocus={() => setOpen(true)} onChange={(e) => { setText(e.target.value); setOpen(true); setAt(-1) }} onKeyDown={key} />
            <button type="button" aria-label="Clear search" onClick={() => { search(''); inputRef.current?.focus() }}><Icon name="x" /></button>
            <ul id="jb-sug" className="jb-sug" role="listbox" aria-label="Suggestions" hidden={!shown}>
                {shown && list.map((x, i) => <li key={`${x.kind}:${x.value || x.label}`} id={`jb-o${i}`} role="option" aria-selected={i === at} onClick={() => choose(x)}><span>{x.label}</span><small>{KIND[x.kind] || 'Recent'}</small><b className="num">{x.count?.toLocaleString('en-IN')}</b></li>)}
            </ul>
        </div>
    )
}
