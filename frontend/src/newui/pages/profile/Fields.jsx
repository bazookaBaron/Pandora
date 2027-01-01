import { useEffect, useId, useRef, useState } from 'react'
import { Icon } from '../../kit'
import { apiFetch } from '../../../lib/apiClient'
import { searchCities, searchColleges } from '../../../lib/useAutoApply'
import { PHONE_CODES, SCHEMA_BY_KEY, SUGGEST_LISTS, MONTH_NAMES, checkAnswer, maskPhoneDigits, optionsOf, splitPhone, typedPhoneDigits } from '../../../../lib/autoapply/setupOptions.js'
import { labelOf, listOf } from './model'

const opt = (o) => (typeof o === 'string' ? { value: o, label: o } : o)
const NONE = []

/** Label, control, help or error. `of` is the key errors and focus use. */
export function Field({ of, label, error, help, wide, group, children }) {
    const id = `pf-${of}`
    const extra = error || help
    const said = extra ? `${id}-h` : undefined
    return (
        <div className={`pf-fd${wide ? ' is-wide' : ''}`} data-key={of} role={group ? 'group' : undefined} aria-labelledby={group ? `${id}-l` : undefined}>
            {group ? <span className="pf-fl" id={`${id}-l`}>{label}</span> : <label className="pf-fl" htmlFor={id}>{label}</label>}
            <div className="pf-in">{children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': said })}</div>
            {extra && <p className={`pf-h${error ? ' is-bad' : ''}`} id={said}>{extra}</p>}
        </div>
    )
}

/** Suggestions under a text box. Returns what the input and the list need. */
function useSuggest({ text, options = NONE, load, onPick, skip }) {
    const [open, setOpen] = useState(false)
    const [at, setAt] = useState(-1)
    const [more, setMore] = useState(NONE)
    const list = useId()
    const term = text.trim().toLowerCase()
    useEffect(() => {
        if (!open || !load || term.length < 2) return undefined
        let on = true
        const t = setTimeout(() => load(term).then((r) => on && setMore(r || NONE), () => {}), 180)
        return () => { on = false; clearTimeout(t) }
    }, [open, load, term])
    const hits = []
    if (open) {
        const seen = new Set((skip || NONE).map((s) => s.toLowerCase()))
        const all = [...options, ...(load && term.length >= 2 ? more : NONE)].map(opt)
        for (const pass of [(l) => l.startsWith(term), (l) => l.includes(` ${term}`), (l) => l.includes(term)]) {
            for (const o of all) {
                if (hits.length >= 8) break
                if (pass(o.label.toLowerCase()) && !seen.has(o.value.toLowerCase())) { seen.add(o.value.toLowerCase()); hits.push(o) }
            }
        }
    }
    const show = open && hits.length > 0 && !(hits.length === 1 && hits[0].label.toLowerCase() === term && !skip)
    const pick = (o) => { onPick(o); setAt(-1); setOpen(false) }
    return {
        show,
        input: {
            role: 'combobox', autoComplete: 'off', 'aria-expanded': show, 'aria-controls': show ? list : undefined, 'aria-autocomplete': 'list', 'aria-activedescendant': show && at >= 0 ? `${list}-${at}` : undefined,
            onFocus: (e) => { if (e.target.value === '' || skip) setOpen(true) },
            onClick: () => setOpen(true),
            onBlur: () => { setOpen(false); setAt(-1) },
        },
        typed: () => { setOpen(true); setAt(-1) },
        key: (e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!open) return setOpen(true); setAt((i) => (hits.length ? (i + (e.key === 'ArrowDown' ? 1 : hits.length) + (i < 0 && e.key === 'ArrowUp' ? 1 : 0)) % hits.length : -1)); return true }
            if (e.key === 'Escape' && show) { e.stopPropagation(); setOpen(false); return true }
            if (e.key === 'Enter' && show && at >= 0) { e.preventDefault(); pick(hits[at]); return true }
            return false
        },
        menu: show && (
            <ul className="pf-sug" role="listbox" id={list} aria-label="Suggestions">
                {hits.map((o, i) => <li key={o.value} id={`${list}-${i}`} role="option" aria-selected={i === at} onPointerDown={(e) => { e.preventDefault(); pick(o) }}>{o.label}</li>)}
            </ul>
        ),
    }
}

/** Free text with suggestions. */
export function Combo({ value, onChange, options, load, ...rest }) {
    const s = useSuggest({ text: value, options, load, onPick: (o) => onChange(o.value) })
    return <div className="pf-combo"><input type="text" {...rest} {...s.input} value={value} onChange={(e) => { onChange(e.target.value); s.typed() }} onKeyDown={(e) => { if (!s.key(e) && e.key === 'Enter') e.preventDefault() }} />{s.menu}</div>
}

/** Several values as removable tags. `free`: values outside the list are taken too. */
export function Tokens({ value, onChange, options, load, free, max, label, id, ...rest }) {
    const [text, setText] = useState('')
    const box = useRef(null)
    const names = new Map((options || NONE).map(opt).map((o) => [o.value, o.label]))
    const full = value.length >= max
    const add = (v) => { if (v && !full && !value.some((t) => t.toLowerCase() === v.toLowerCase())) onChange([...value, v]); setText('') }
    const s = useSuggest({ text, options, load, skip: value, onPick: (o) => add(o.value) })
    const enter = (raw) => {
        const t = raw.trim().replace(/,+$/, '').trim()
        if (!t) return setText('')
        const hit = (options || NONE).map(opt).find((o) => o.label.toLowerCase() === t.toLowerCase() || o.value.toLowerCase() === t.toLowerCase())
        if (hit) add(hit.value)
        else if (free) add(t)
    }
    return (
        <div className="pf-combo">
            <div className="pf-tok" ref={box} onPointerDown={(e) => { if (e.target === box.current) { e.preventDefault(); box.current.querySelector('input')?.focus() } }}>
                {value.map((v) => <span className="pf-tk" key={v}>{names.get(v) || v}<button type="button" aria-label={`Remove ${names.get(v) || v}`} onClick={() => { onChange(value.filter((t) => t !== v)); box.current?.querySelector('input')?.focus() }}><Icon name="x" /></button></span>)}
                <input type="text" id={id} {...rest} {...s.input} aria-label={full ? `${label}, full` : undefined} readOnly={full} placeholder={full ? `${max} at most` : value.length ? 'Add' : `Add ${label.toLowerCase()}`} value={text}
                    onChange={(e) => { if (free && /,/.test(e.target.value)) enter(e.target.value); else setText(e.target.value); s.typed() }}
                    onBlur={() => { s.input.onBlur(); enter(text) }}
                    onKeyDown={(e) => {
                        if (s.key(e)) return
                        if (e.key === 'Enter') { e.preventDefault(); enter(text) } else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1))
                    }} />
            </div>
            {s.menu}
        </div>
    )
}

export function YesNo({ id, value, onChange, options, ...rest }) {
    return (
        <div className="pf-radios" id={id} {...rest}>
            {options.map(opt).map((o) => <label key={o.value}><input type="radio" name={id} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />{o.label}</label>)}
        </div>
    )
}

function Phone({ value, onChange, country, ...rest }) {
    const parts = splitPhone(value)
    const [own, setOwn] = useState(() => (!value && country && PHONE_CODES.find((c) => c.label.startsWith(country))?.cc) || parts.cc)
    const cc = value ? parts.cc : own, digits = value ? parts.digits : ''
    const put = (c, d) => onChange(d ? `+${c} ${d}` : '')
    return (
        <>
            <select className="is-cc" aria-label="Country code" value={cc} onChange={(e) => { setOwn(e.target.value); put(e.target.value, digits) }}>{PHONE_CODES.map((c) => <option key={c.cc} value={c.cc}>{`+${c.cc} ${c.label.replace(/\s*\(?\+\d+\)?\s*$/, '')}`}</option>)}</select>
            <input {...rest} type="tel" inputMode="numeric" autoComplete="tel-national" className="is-rest" maxLength={20} placeholder={cc === '91' ? '98765 43210' : 'Digits only'} value={maskPhoneDigits(cc, digits)} onChange={(e) => { setOwn(cc); put(cc, typedPhoneDigits(cc, e.target.value)) }} />
        </>
    )
}

/** Month and year as two lists (a month box does not exist in every browser). */
function Month({ value, onChange, id, label, disabled, ...rest }) {
    const [y0 = '', m0 = ''] = /^\d{4}-\d{2}/.test(value || '') ? value.split('-') : ['', '']
    const [half, setHalf] = useState({ y: y0, m: m0 })
    const y = y0 || half.y, m = m0 || half.m
    const put = (ny, nm) => { setHalf({ y: ny, m: nm }); onChange(ny && nm ? `${ny}-${nm}` : '') }
    const last = new Date().getFullYear()
    return (
        <>
            <select {...rest} id={id} className="is-half" aria-label={`${label}, month`} disabled={disabled} value={m} onChange={(e) => put(y, e.target.value)}><option value="">Month</option>{MONTH_NAMES.map((n, i) => <option key={n} value={String(i + 1).padStart(2, '0')}>{n.slice(0, 3)}</option>)}</select>
            <select className="is-half" aria-label={`${label}, year`} disabled={disabled} value={y} onChange={(e) => put(e.target.value, m)}><option value="">Year</option>{Array.from({ length: last - 1949 }, (_, i) => String(last - i)).map((n) => <option key={n}>{n}</option>)}</select>
        </>
    )
}

const companies = (q) => apiFetch(`/api/autoapply/companies/suggest?q=${encodeURIComponent(q)}`).then((d) => d?.companies || [])
const schools = (q) => searchColleges(q)
const LOAD = { companies, schools }
const day = (years, days = 0) => { const d = new Date(); d.setFullYear(d.getFullYear() + years); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const FILLS = { 'fields.first_name': 'given-name', 'fields.last_name': 'family-name', 'fields.postal_code': 'postal-code', 'fields.address_line1': 'address-line1', 'fields.linkedin': 'url' }
const PLACE = { 'fields.linkedin': 'linkedin.com/in/your-name' }
const QUICK = { 0: 'Now' }

/** One question of the job-form list, or of the extra list for the person's field. */
export function Answer({ k, q = SCHEMA_BY_KEY.get(k), a, set, error, label }) {
    const v = a[k] ?? ''
    const put = (n) => set(k, n)
    const yn = q.type === 'yesno' || (q.type === 'select' && !q.allowOther && optionsOf(q).length <= 2)
    const help = k === 'facts.disciplinary_action' ? 'Inquiries by an employer or regulator count too.' : k === 'facts.date_of_birth' || q.showWith ? q.help : ['facts.total_experience_years', 'facts.relevant_experience_years'].includes(k) ? undefined : q.unit === 'lpa' ? 'A year. 12.5, or the full amount in rupees.' : undefined
    return (
        <Field of={k} label={label || (k.includes('facts.disciplinary') ? 'Disciplinary action or criminal charges' : k in { 'facts.has_linkedin': 1 } ? 'On LinkedIn' : q.when || !SCHEMA_BY_KEY.has(k) ? q.label : labelOf(k))} error={error} help={help} group={yn} wide={q.type === 'multiselect' || k === 'fields.address_line1'}>
            {(p) => {
                if (yn) return <YesNo {...p} value={v} onChange={put} options={optionsOf(q)} />
                if (q.widget === 'phone') return <Phone {...p} country={a['fields.country']} value={v} onChange={put} />
                if (q.type === 'multiselect') return <Tokens {...p} label={label || labelOf(k)} options={optionsOf(q)} max={q.maxItems} value={listOf(v)} onChange={(l) => put(l.join(q.joiner || ', '))} />
                if (k === 'fields.city') return <Combo {...p} options={NONE} load={(t) => searchCities(t, a['fields.state'])} value={v} onChange={put} placeholder="Type your city" />
                if (q.allowOther) return <Combo {...p} options={optionsOf(q)} value={v} onChange={put} />
                if (q.type === 'select') return <select {...p} value={v} onChange={(e) => put(e.target.value)}><option value="">Choose</option>{optionsOf(q).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                if (q.suggest) return <Combo {...p} options={SUGGEST_LISTS[q.suggest]()} load={LOAD[q.suggest]} maxLength={q.max} value={v} onChange={put} />
                if (q.type === 'date') return <input {...p} type="date" min={q.lwd ? day(0, -183) : q.maxAge ? day(-q.maxAge) : undefined} max={q.lwd ? day(1) : q.minAge ? day(-q.minAge) : undefined} value={v} onChange={(e) => put(e.target.value)} />
                if (q.type === 'number') {
                    return (
                        <>
                            {q.unit === 'lpa' && <span className="pf-u" aria-hidden="true">₹</span>}
                            <input {...p} type="text" inputMode="decimal" className="is-num" maxLength={12} value={v} onChange={(e) => put(e.target.value)} onBlur={() => { const r = checkAnswer(q, v); if (v && r.ok && r.value !== v) put(r.value) }} />
                            <span className="pf-u">{q.unit === 'lpa' ? 'LPA' : q.unit}</span>
                            {q.chips && <span className="pf-quick">{q.chips.map((n) => <button key={n} type="button" aria-pressed={String(n) === String(v)} onClick={() => put(String(n))}>{QUICK[n] || n}</button>)}</span>}
                        </>
                    )
                }
                const url = /linkedin|github|website|portfolio_url/.test(k)
                return <input {...p} type={url ? 'url' : 'text'} inputMode={q.inputMode} autoComplete={FILLS[k] || 'off'} maxLength={q.max || 300} placeholder={PLACE[k] || q.placeholder} value={v} onChange={(e) => put(q.digits ? e.target.value.replace(/\D/g, '') : e.target.value)} onBlur={() => { if (url && v) { const r = checkAnswer(q, v); if (r.ok && r.value !== v) put(r.value) } }} />
            }}
        </Field>
    )
}

/** One job or degree while editing. Lines from an older resume reader are plain text: they can be kept or removed. */
export function ItemEdit({ kind, i, item, set, remove, errors, open }) {
    const key = kind === 'job' ? 'experience' : 'education'
    const at = (k) => ({ of: `${key}.${i}.${k}`, error: errors[`${key}.${i}.${k}`] })
    const text = (k, label, extra = {}) => <Field {...at(k)} label={label}>{(p) => <input type="text" maxLength={120} {...p} {...extra} value={item[k] || ''} onChange={(e) => set({ ...item, [k]: e.target.value })} />}</Field>
    const combo = (k, label, options, load) => <Field {...at(k)} label={label}>{(p) => <Combo {...p} options={options} load={load} maxLength={120} value={item[k] || ''} onChange={(v) => set({ ...item, [k]: v })} />}</Field>
    const title = typeof item === 'string' ? item : kind === 'job' ? [item.title, item.company].filter(Boolean).join(', ') || 'New job' : [item.degree, item.school].filter(Boolean).join(', ') || 'New degree'
    const now = item.current || item.end === 'Present'
    if (typeof item === 'string') return <li className="pf-item is-line"><span>{item}</span><button type="button" className="pf-rm" onClick={remove}>Remove</button></li>
    return (
        <li className="pf-item">
            <details open={open || Object.keys(errors).some((k) => k.startsWith(`${key}.${i}.`)) || undefined}>
                <summary><b>{title}</b><Icon name="down" /></summary>
                <div className="pf-rows">
                    {kind === 'job' ? <>
                        {combo('title', 'Job title', SUGGEST_LISTS.titles())}
                        {combo('company', 'Employer', SUGGEST_LISTS.companies(), companies)}
                        {text('location', 'Place')}
                        <Field {...at('start')} label="From">{(p) => <Month {...p} label="From" value={item.start} onChange={(v) => set({ ...item, start: v })} />}</Field>
                        {!now && <Field {...at('end')} label="To">{(p) => <Month {...p} label="To" value={item.end} onChange={(v) => set({ ...item, end: v, current: false })} />}</Field>}
                        <label className="pf-chk is-in"><input type="checkbox" checked={!!now} onChange={(e) => set({ ...item, current: e.target.checked, end: '' })} />I work here now</label>
                        <Field {...at('description')} label="What you did" wide>{(p) => <textarea {...p} rows={3} maxLength={2000} value={item.description ?? (Array.isArray(item.bullets) ? item.bullets.join('\n') : '')} onChange={(e) => set({ ...item, description: e.target.value })} />}</Field>
                    </> : <>
                        {combo('degree', 'Degree', SUGGEST_LISTS.degrees())}
                        {combo('field', 'Branch', optionsOf(SCHEMA_BY_KEY.get('facts.education_branch')))}
                        {combo('school', 'College', SUGGEST_LISTS.schools(), schools)}
                        <div className="pf-fd" data-key={`${key}.${i}.end_year`} role="group" aria-label="Years">
                            <span className="pf-fl">Years</span>
                            <div className="pf-in">{['start_year', 'end_year'].map((k) => <input key={k} type="text" inputMode="numeric" className="is-num" maxLength={4} aria-label={k === 'start_year' ? 'First year' : 'Last year'} placeholder={k === 'start_year' ? 'From' : 'To'} aria-invalid={errors[`${key}.${i}.${k}`] ? true : undefined} value={item[k] || ''} onChange={(e) => set({ ...item, [k]: e.target.value.replace(/\D/g, '') })} />)}</div>
                            {(errors[`${key}.${i}.start_year`] || errors[`${key}.${i}.end_year`]) && <p className="pf-h is-bad">{errors[`${key}.${i}.start_year`] || errors[`${key}.${i}.end_year`]}</p>}
                        </div>
                        {text('score', 'Marks', { placeholder: '8.1 CGPA or 72%' })}
                        <label className="pf-chk is-in"><input type="checkbox" checked={!!item.pursuing} onChange={(e) => set({ ...item, pursuing: e.target.checked })} />Still studying</label>
                    </>}
                </div>
                <button type="button" className="pf-rm" onClick={remove}>Remove this {kind}</button>
            </details>
        </li>
    )
}
