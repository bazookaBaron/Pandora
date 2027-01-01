// Profession or role: type, or open the whole list.
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { Icon } from '../../kit'
import { PLACE, TAB, find, hue, low, nf, short } from './model.js'
import { useElsewhere, useSettled } from './data.js'

const NONE = []
/** value: name of what is shown. small: only professions, without `except` (picking a second one). ref.open(fields): that list. */
export const Search = forwardRef(function Search({ v, country, value, second, except, onPick, onClear }, ref) {
    const [text, setText] = useState(null) // null = not searching
    const [only, setOnly] = useState(null)
    const [act, setAct] = useState(-1)
    const input = useRef(null)
    const box = useRef(null)
    const list = useRef(null)
    const open = text !== null
    useImperativeHandle(ref, () => ({ open: (fields) => { input.current.focus(); setText(''); setOnly(fields || null) } }), [])
    const close = () => { setText(null); setOnly(null); setAct(-1) }
    useEffect(() => {
        if (!open) return undefined
        const out = (e) => { if (!box.current?.contains(e.target)) close() }
        document.addEventListener('pointerdown', out)
        return () => document.removeEventListener('pointerdown', out)
    }, [open])

    const here = useMemo(() => {
        if (!open || !v) return NONE
        const all = find(text, { fields: only && !text ? v.fields.filter((f) => only.includes(f.k)) : v.fields, roles: v.roles, all: v.all })
        return all.filter((o) => (second ? o.f && !o.r && o.f !== except : !(o.all && only)))
    }, [open, text, only, v, second, except])
    const q = useSettled(text || '').trim().toLowerCase()
    const lost = open && !second && !!v && !!text?.trim() && !here.length && q === text.trim().toLowerCase()
    const others = Object.keys(TAB).filter((c) => c !== country)
    const asked = useElsewhere(lost ? q : '', others)
    const away = lost ? asked.flatMap((a, i) => [...(a.data?.fields || []).map((f) => ({ f: f.id, l: f.label, n: f.open, o: others[i] })), ...(a.data?.roles || []).map((r) => ({ r: r.role, f: r.field, l: r.label, n: r.open, o: others[i] }))]).filter((o, i, a) => a.findIndex((x) => x.l === o.l) === i).slice(0, 6) : NONE
    const opts = here.length ? here : away
    const waiting = lost ? asked.some((a) => a.isFetching) : !!text?.trim() && !here.length && !second
    const max = Math.max(1, ...opts.filter((o) => !o.all).map((o) => o.n))

    const pick = (o) => { close(); input.current.blur(); onPick(o) }
    const key = (e) => {
        if (e.key === 'Escape' && open) { e.stopPropagation(); close(); return }
        if (e.key === 'Enter') { const o = opts[Math.max(0, act)]; if (open && o) pick(o); return }
        if (e.key === 'Tab') return close()
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        if (!open) return setText('')
        if (!opts.length) return
        const next = (act + (e.key === 'ArrowDown' ? 1 : act < 0 ? 0 : -1) + opts.length) % opts.length
        setAct(next)
        list.current?.children[next]?.scrollIntoView({ block: 'nearest' })
    }
    return (
        <div className="nm-q" ref={box}>
            <Icon name="search" />
            <input ref={input} type="text" role="combobox" autoComplete="off" spellCheck="false" aria-expanded={open} aria-controls="nm-ol" aria-activedescendant={act >= 0 && open ? `nm-o${act}` : undefined} aria-label="Find a profession or role" placeholder="Profession or role" maxLength={60}
                value={open ? text : value} onFocus={() => { if (!open) setText('') }} onClick={() => { if (!open) setText('') }} onChange={(e) => { setText(e.target.value); setAct(-1) }} onKeyDown={key} />
            {(value || text) && <button type="button" className="nm-cl" aria-label={text ? 'Clear the words' : 'Clear, show all professions'} onClick={() => { if (text) { setText(''); input.current.focus() } else { close(); onClear() } }}><Icon name="x" /></button>}
            {open && v && (
                <ul className="nm-op" id="nm-ol" role="listbox" aria-label="Professions and roles" ref={list}>
                    {opts.map((o, i) => (
                        <li key={`${o.o || ''}${o.r || o.f || 'all'}`} id={`nm-o${i}`} role="option" aria-selected={i === act} onPointerDown={(e) => e.preventDefault()} onClick={() => pick(o)}>
                            <span>{o.l}{(o.r || o.o) && <small>{o.o ? `None in ${PLACE[country]} now` : `Role in ${low(short(o.f))}`}</small>}</span>
                            {!o.all && !o.o && <i style={{ width: Math.max(2, (o.n / max) * 56), '--g': hue(o.f) }} />}
                            <b className="num">{o.o ? `${TAB[o.o]} ` : ''}{nf(o.n)}</b>
                        </li>
                    ))}
                    {!opts.length && <li className="nm-no" role="option" aria-disabled="true" aria-selected="false">{waiting ? 'Searching' : `Nothing called “${text}”. Try a shorter word, such as analyst, nurse or sales.`}</li>}
                </ul>
            )}
        </div>
    )
})
