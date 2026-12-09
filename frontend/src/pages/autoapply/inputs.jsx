import { useEffect, useId, useMemo, useState } from 'react'
import { useCompanySuggest } from '../../lib/useAutoApply'
import { COMPANIES_COMMON, DEGREES, MONTH_NAMES, ORG_RE } from '../../../lib/autoapply/setupOptions.js'

// Shared Auto Apply inputs. Dropdown first, "Other" always available and validated (same rules as the server).
// Reuses the existing cyan-theme classes (input-field, provider-select, aa-opt, aa-chip, aa-err ...).

export function FieldError({ id, msg }) {
    return msg ? <div id={id} className="aa-err" role="alert">{msg}</div> : null
}

/** null when fine. Company / school / free org names: 2-80 chars, a letter or digit, no < > */
export function validateOrgName(v, { min = 2, max = 80, label = 'name' } = {}) {
    const t = String(v ?? '').replace(/\s+/g, ' ').trim()
    if (!t) return null
    if (/[<>]/.test(t)) return 'Remove < and > characters.'
    if (t.length < min) return `The ${label} needs at least ${min} characters.`
    if (t.length > max) return `At most ${max} characters.`
    if (!/[\p{L}\p{N}]/u.test(t)) return `Enter a real ${label}.`
    return null
}


/** Rank options for a typed term: prefix > word-start > contains > all-words; empty term keeps list order. */
function rankMatches(options, needle, limit) {
    if (!needle) return options.slice(0, limit)
    const words = needle.split(/\s+/).filter(Boolean)
    const scored = []
    for (const o of options) {
        const l = o.toLowerCase()
        let s = -1
        if (l === needle) s = 0
        else if (l.startsWith(needle)) s = 1
        else if (l.includes(` ${needle}`)) s = 2
        else if (l.includes(needle)) s = 3
        else if (words.length > 1 && words.every((w) => l.includes(w))) s = 4
        if (s >= 0) scored.push([s, o])
    }
    return scored.sort((a, b) => a[0] - b[0]).slice(0, limit).map((x) => x[1])
}

/**
 * Searchable single select for long lists (cities, degrees, branches ...). Type to filter, arrows + Enter to pick.
 * allowOther: text that matches no option is kept as the answer (validated by `check`), like the old "Other".
 */
export function SearchSelect({ id, value, onChange, options, invalid, describedBy, onBlur, check, allowOther = false, placeholder = 'Search or choose', required, otherValue = 'Other' }) {
    const labelOf = (v) => options.find((o) => o.value === v)?.label ?? (v === otherValue ? '' : v ?? '')
    const [text, setText] = useState(labelOf(value))
    const [open, setOpen] = useState(false)
    const [typed, setTyped] = useState(false)
    const [hi, setHi] = useState(-1)
    const listId = useId()
    useEffect(() => { if (!open) { setText(labelOf(value)); setTyped(false) } }, [value, open]) // eslint-disable-line react-hooks/exhaustive-deps
    // the whole list until the user types: the current answer's text must not filter it away
    const needle = typed ? text.trim().toLowerCase() : ''
    const pickable = useMemo(() => options.filter((o) => o.value !== otherValue), [options, otherValue])
    const shown = useMemo(() => {
        const exactLabel = pickable.some((o) => o.label.toLowerCase() === needle)
        if (!needle || exactLabel) return pickable.slice(0, 60)
        const ranked = rankMatches(pickable.map((o) => o.label), needle, 60)
        return ranked.map((l) => pickable.find((o) => o.label === l))
    }, [pickable, needle])
    const err = allowOther && value && !options.some((o) => o.value === value) && value !== otherValue ? check?.(value) : null
    function pick(o) { onChange(o.value); setText(o.label); setOpen(false); onBlur?.() }
    function close() {
        setOpen(false)
        const t = text.trim()
        if (!typed) { setText(labelOf(value)); onBlur?.(); return }
        const hit = pickable.find((o) => o.label.toLowerCase() === t.toLowerCase())
        if (hit) { if (hit.value !== value) onChange(hit.value) } else if (t && allowOther) onChange(t)
        else if (!t && value) onChange('')
        else setText(labelOf(value))
        onBlur?.()
    }
    return (
        <div style={{ position: 'relative' }}>
            <input id={id} className="input-field aa-ss" value={text} placeholder={placeholder} autoComplete="off" role="combobox"
                aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-required={required} aria-invalid={invalid || !!err} aria-describedby={describedBy}
                onChange={(e) => { setText(e.target.value); setTyped(true); setOpen(true); setHi(-1) }}
                onFocus={(e) => { setOpen(true); e.target.select?.() }}
                onBlur={() => setTimeout(close, 100)}
                onKeyDown={(e) => {
                    if (e.key === 'Escape') { setOpen(false); setText(labelOf(value)) }
                    else if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi((h) => Math.min(shown.length - 1, h + 1)) }
                    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)) }
                    else if (e.key === 'Enter' && open) { e.preventDefault(); e.stopPropagation(); if (hi >= 0 && shown[hi]) pick(shown[hi]); else if (shown.length === 1) pick(shown[0]); else close() }
                }} />
            {open && shown.length === 0 && !(allowOther && text.trim()) && (
                <div id={listId} className="aa-multi-opts aa-ss-list" role="listbox" aria-label="Options">
                    <div className="aa-ss-empty">No match. Clear the box to see every option.</div>
                </div>
            )}
            {open && (shown.length > 0 || (allowOther && text.trim())) && (
                <div id={listId} className="aa-multi-opts aa-ss-list" role="listbox" aria-label="Options">
                    {shown.map((o, i) => (
                        <button key={o.value} type="button" role="option" aria-selected={o.value === value} className={`aa-opt${i === hi ? ' is-hi' : ''}`}
                            onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o)}>{o.label}</button>
                    ))}
                    {allowOther && typed && text.trim() && !shown.some((o) => o.label.toLowerCase() === needle) && (
                        <button type="button" role="option" aria-selected="false" className="aa-opt" onMouseDown={(e) => e.preventDefault()}
                            onClick={() => { onChange(text.trim()); setOpen(false); onBlur?.() }}>Other: use &ldquo;{text.trim().slice(0, 40)}&rdquo;</button>
                    )}
                </div>
            )}
            <FieldError msg={err} />
        </div>
    )
}

/** A typeahead: type to filter `options` (strings); pick one, or keep what you typed ("Other"). */
export function ListCombo({ id, value, onChange, options, placeholder, maxLength = 120, invalid, describedBy, onBlur, pattern, onType }) {
    const [open, setOpen] = useState(false)
    const listId = useId()
    const needle = String(value || '').trim().toLowerCase()
    const matches = useMemo(() => rankMatches(options, needle, 40), [options, needle])
    const [hi, setHi] = useState(-1)
    const exact = options.some((o) => o.toLowerCase() === needle)
    const typed = String(value || '').trim()
    return (
        <div style={{ position: 'relative' }}>
            <input id={id} className="input-field" value={value ?? ''} maxLength={maxLength} placeholder={placeholder} autoComplete="off"
                role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-invalid={invalid} aria-describedby={describedBy}
                pattern={pattern}
                onChange={(e) => { onChange(e.target.value); onType?.(e.target.value); setOpen(true); setHi(-1) }}
                onFocus={() => setOpen(true)}
                onBlur={() => { setTimeout(() => setOpen(false), 120); onBlur?.() }}
                onKeyDown={(e) => {
                    if (e.key === 'Escape') setOpen(false)
                    else if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi((h) => Math.min(matches.length - 1, h + 1)) }
                    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)) }
                    else if (e.key === 'Enter' && open) { if (hi >= 0 && matches[hi]) { e.preventDefault(); e.stopPropagation(); onChange(matches[hi]); onType?.(matches[hi]) } setOpen(false) }
                }} />
            {open && (matches.length > 0 || (typed && !exact)) && (
                <div id={listId} className="aa-multi-opts" role="listbox" aria-label="Suggestions"
                    style={{ position: 'absolute', zIndex: 20, left: 0, right: 0, top: '100%', marginTop: 4, padding: 8, background: 'var(--surface, #0b1a1f)', border: '1px solid var(--border, #1f3a42)', borderRadius: 8, maxHeight: 260, overflowY: 'auto' }}>
                    {matches.map((o, i) => (
                        <button key={o} type="button" role="option" aria-selected={i === hi || o.toLowerCase() === needle} className={`aa-opt${i === hi ? ' is-hi' : ''}`}
                            onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(o); onType?.(o); setOpen(false) }}>{o}</button>
                    ))}
                    {typed && !exact && (
                        <button type="button" role="option" aria-selected="false" className="aa-opt"
                            onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(false)}>Other: use &ldquo;{typed.slice(0, 40)}&rdquo;</button>
                    )}
                </div>
            )}
        </div>
    )
}

/** Company typeahead: popular names + open-job companies (/companies/suggest) + "Other: add anyway". */
export function CompanyCombo({ id, value, onChange, placeholder = 'Search or type a company', maxLength = 80, invalid, describedBy, onBlur, extra = [] }) {
    const term = String(value || '').trim()
    const live = useCompanySuggest(term.length >= 2 ? term : '')
    const options = useMemo(() => {
        const seen = new Set()
        const out = []
        for (const c of [...(term.length >= 2 ? live.data?.companies || [] : []), ...extra, ...COMPANIES_COMMON]) {
            const k = String(c).toLowerCase()
            if (!seen.has(k)) { seen.add(k); out.push(String(c)) }
        }
        return out
    }, [live.data, extra, term])
    return <ListCombo id={id} value={value} onChange={onChange} options={options} placeholder={placeholder} maxLength={maxLength} invalid={invalid} describedBy={describedBy} onBlur={onBlur} />
}

/** Chips of companies (blocked list / must-apply): pick from suggestions or "Other: add anyway", validated. */
export function CompanyChips({ id, label, values, onChange, max = 50, hint, maxLen = 80, disabled }) {
    const [text, setText] = useState('')
    const [err, setErr] = useState('')
    function add(raw) {
        const name = String(raw || '').replace(/\s+/g, ' ').trim()
        if (!name) return
        const e = validateOrgName(name, { max: maxLen, label: 'company name' })
        if (e) { setErr(e); return }
        if (values.length >= max) { setErr(`Up to ${max} companies.`); return }
        setErr('')
        if (!values.some((v) => v.toLowerCase() === name.toLowerCase())) onChange([...values, name])
        setText('')
    }
    return (
        <div className="aa-field">
            {label && <label className="field-label" htmlFor={id}>{label}</label>}
            <div className="aa-row" style={{ gap: 8, alignItems: 'flex-start' }}>
                <div style={{ flex: '1 1 220px', minWidth: 0 }}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(text) } }}>
                    <CompanyCombo id={id} value={text} onChange={(v) => { setText(v.replace(/,/g, '')); setErr('') }} maxLength={maxLen}
                        invalid={!!err} describedBy={`${id}-hint ${err ? `${id}-err` : ''}`.trim()} placeholder={values.length >= max ? `Up to ${max}` : 'Search or type a company'} />
                </div>
                <button type="button" className="aa-btn" onClick={() => add(text)} disabled={disabled || values.length >= max || !text.trim()}>Add</button>
            </div>
            <div id={`${id}-hint`} className="field-hint">{hint || `Pick a suggestion, or type a name and add it anyway. ${values.length}/${max}`}</div>
            <FieldError id={`${id}-err`} msg={err} />
            {values.length > 0 && (
                <div className="aa-chips" style={{ marginTop: 8 }}>
                    {values.map((v) => (
                        <span key={v} className="aa-chip">{v}<button type="button" aria-label={`Remove ${v}`} disabled={disabled} onClick={() => onChange(values.filter((x) => x !== v))}>×</button></span>
                    ))}
                </div>
            )}
        </div>
    )
}

/**
 * Dropdown with a trailing "Other". Choosing Other (or holding a value that is not in the list) shows a text box;
 * the typed value is the answer. `check(text)` -> error message | null validates it.
 */
export function SelectWithOther({ id, value, onChange, options, invalid, describedBy, onBlur, check, otherPlaceholder = 'Type it here', required, otherValue = 'Other' }) {
    const known = options.some((o) => o.value === value)
    const [forceOther, setForceOther] = useState(false)
    const isOther = forceOther || (!!value && !known) || value === otherValue
    const sel = isOther ? '__other' : value ?? ''
    const typed = value === otherValue ? '' : (!known ? value || '' : '')
    const err = isOther && typed ? check?.(typed) : null
    const listOpts = options.filter((o) => o.value !== otherValue)
    return (
        <>
            <select id={id} className="input-field provider-select" value={sel} aria-required={required} aria-invalid={invalid || !!err} aria-describedby={describedBy}
                onChange={(e) => {
                    if (e.target.value === '__other') { setForceOther(true); onChange(otherValue) } else { setForceOther(false); onChange(e.target.value); onBlur?.() }
                }}>
                <option value="">Choose…</option>
                {listOpts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                <option value="__other">Other…</option>
            </select>
            {isOther && (
                <div style={{ marginTop: 8 }}>
                    <input className="input-field" aria-label="Other, type it" value={typed} maxLength={60} placeholder={otherPlaceholder} autoComplete="off"
                        aria-invalid={!!err} onChange={(e) => onChange(e.target.value || otherValue)} onBlur={onBlur} />
                    <FieldError msg={err} />
                </div>
            )}
        </>
    )
}

const pad2 = (n) => String(n).padStart(2, '0')

/** Month + year selects -> 'YYYY-MM' (or 'Present' when allowPresent and ticked). Old text values are mapped when possible. */
export function MonthYearInput({ id, value, onChange, allowPresent = false, invalid, describedBy, label, minYear = 1970, maxYear }) {
    const nowY = new Date().getFullYear()
    const top = maxYear ?? nowY + 1
    const present = value === 'Present'
    const mm = /^(\d{4})-(\d{2})$/.exec(value || '')
    // keep a half-picked month / year locally; the value only changes once both are chosen
    const [parts, setParts] = useState({ m: mm ? mm[2] : '', y: mm ? mm[1] : '' })
    useEffect(() => { if (mm) setParts({ m: mm[2], y: mm[1] }) }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
    const years = Array.from({ length: top - minYear + 1 }, (_, i) => String(top - i))
    const set = (k) => (e) => {
        const next = { ...parts, [k]: e.target.value }
        setParts(next)
        onChange(next.m && next.y ? `${next.y}-${next.m}` : '')
    }
    const common = { className: 'input-field provider-select', 'aria-invalid': invalid, 'aria-describedby': describedBy }
    return (
        <div role="group" aria-label={label}>
            <div className="aa-dmy" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <select id={id} {...common} aria-label={`${label || 'Date'} month`} value={present ? '' : parts.m} disabled={present} onChange={set('m')}>
                    <option value="">Month</option>
                    {MONTH_NAMES.map((n, i) => <option key={n} value={pad2(i + 1)}>{n}</option>)}
                </select>
                <select {...common} aria-label={`${label || 'Date'} year`} value={present ? '' : parts.y} disabled={present} onChange={set('y')}>
                    <option value="">Year</option>
                    {years.map((y) => <option key={y} value={y}>{y}</option>)}
                </select>
            </div>
            {allowPresent && (
                <label className="aa-check" style={{ marginTop: 6 }}>
                    <input type="checkbox" checked={present} onChange={(e) => onChange(e.target.checked ? 'Present' : '')} />
                    <span>I currently work here (Present)</span>
                </label>
            )}
        </div>
    )
}

/** Skills as chips: pick from a list or add an Other skill (validated). */
export function SkillChips({ id, values, onChange, options, max = 80, invalid, describedBy }) {
    const [text, setText] = useState('')
    const [err, setErr] = useState('')
    const has = (s) => values.some((v) => v.toLowerCase() === s.toLowerCase())
    function add(raw) {
        const name = String(raw || '').replace(/\s+/g, ' ').trim()
        if (!name) return
        if (/[<>]/.test(name)) { setErr('Remove < and > characters.'); return }
        if (name.length > 60) { setErr('A skill is at most 60 characters.'); return }
        if (!/[\p{L}\p{N}]/u.test(name)) { setErr('Enter a real skill.'); return }
        if (values.length >= max) { setErr(`At most ${max} skills.`); return }
        setErr('')
        if (!has(name)) onChange([...values, name])
        setText('')
    }
    return (
        <div>
            {values.length > 0 && (
                <div className="aa-chips" style={{ marginBottom: 8 }} aria-label="Skills">
                    {values.map((v) => (
                        <span key={v} className="aa-chip">{v}<button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}>×</button></span>
                    ))}
                </div>
            )}
            <div onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(text) } }}>
                <ListCombo id={id} value={text} onChange={(v) => { setText(v.replace(/,/g, '')); setErr('') }} options={options.filter((o) => !has(o))} maxLength={60}
                    placeholder="Search a skill, or type your own" invalid={invalid || !!err} describedBy={describedBy} />
            </div>
            <div className="aa-row" style={{ marginTop: 6 }}>
                <button type="button" className="aa-btn" disabled={!text.trim()} onClick={() => add(text)}>Add{options.some((o) => o.toLowerCase() === text.trim().toLowerCase()) ? '' : ' as Other'}</button>
                <span className="aa-faint">{values.length}/{max}</span>
            </div>
            <FieldError msg={err} />
        </div>
    )
}

export { DEGREES, ORG_RE }
