import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useCompanySuggest } from '../../lib/useAutoApply'
import { COMPANIES_COMMON, CURRENT_TITLE_OPTIONS, DEGREES, MONTH_NAMES, ORG_RE, fmtNum, parseNumber } from '../../../lib/autoapply/setupOptions.js'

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
 * Where an open list goes: a layer over the page, under its box, or above it when there is more room there. It never
 * grows past the visible part of the screen (the phone keyboard counts). -> { up, room }
 */
function useLayer(ref, open, want = 340) {
    const [at, setAt] = useState({ up: false, room: want })
    useLayoutEffect(() => {
        if (!open) return undefined
        const vv = window.visualViewport
        const place = () => {
            const r = ref.current?.getBoundingClientRect()
            if (!r) return
            const top = vv ? vv.offsetTop : 0
            const below = top + (vv ? vv.height : window.innerHeight) - r.bottom - 14
            const above = r.top - top - 14
            const up = below < Math.min(want, 240) && above > below
            setAt({ up, room: Math.max(140, Math.min(want, up ? above : below)) })
        }
        place()
        const box = vv || window
        box.addEventListener('resize', place)
        return () => box.removeEventListener('resize', place)
    }, [ref, open, want])
    return at
}
const layerStyle = ({ up, room }) => ({ position: 'absolute', zIndex: 40, left: 0, right: 0, maxHeight: room, ...(up ? { bottom: 'calc(100% + 4px)', top: 'auto', marginTop: 0 } : { top: 'calc(100% + 4px)', marginTop: 0 }) })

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
    const box = useRef(null)
    const layer = layerStyle(useLayer(box, open, 260))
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
        <div ref={box} style={{ position: 'relative' }}>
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
                <div id={listId} className="aa-multi-opts aa-ss-list" role="listbox" aria-label="Options" style={layer}>
                    <div className="aa-ss-empty">No match. Clear the box to see every option.</div>
                </div>
            )}
            {open && (shown.length > 0 || (allowOther && text.trim())) && (
                <div id={listId} className="aa-multi-opts aa-ss-list" role="listbox" aria-label="Options" style={layer}>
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
    const box = useRef(null)
    const layer = layerStyle(useLayer(box, open, 260))
    const listId = useId()
    const needle = String(value || '').trim().toLowerCase()
    const matches = useMemo(() => rankMatches(options, needle, 40), [options, needle])
    const [hi, setHi] = useState(-1)
    const exact = options.some((o) => o.toLowerCase() === needle)
    const typed = String(value || '').trim()
    return (
        <div ref={box} style={{ position: 'relative' }}>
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
                    style={{ ...layer, padding: 8, boxSizing: 'border-box', background: 'var(--surface, #0b1a1f)', border: '1px solid var(--border, #1f3a42)', borderRadius: 8, overflowY: 'auto', boxShadow: '0 8px 24px rgba(0, 0, 0, .35)' }}>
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

// ── typed numbers (setup "Work and pay") ─────────────────────────────────────

/** Years with −/+ (step 0.5) and a "years" suffix. Free typing allowed; the value is the typed text (checked by checkAnswer). */
export function NumberUnitInput({ id, value, onChange, onBlur, invalid, describedBy, required, unit = 'years', step: step0 = 0.5, min: min0 = 0, max: max0 = 50 }) {
    // props may arrive as undefined / strings from the server question list: never let NaN reach the box
    const fin = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d)
    const step = fin(step0, 0.5) || 0.5
    const min = fin(min0, 0)
    const max = fin(max0, 50)
    const parsed = parseNumber(value, unit)
    const n = Number.isFinite(parsed) ? parsed : null
    const bump = (d) => {
        const base = n ?? 0
        const next = Math.min(max, Math.max(min, Math.round((base + d) / step) * step))
        onChange(fmtNum(Number.isFinite(next) ? next : 0, 1)); onBlur?.()
    }
    return (
        <div className="aa-numunit">
            <button type="button" className="aa-btn aa-step" aria-label={`Decrease by ${step}`} onClick={() => bump(-step)} disabled={n !== null && n <= min}>−</button>
            <span className="aa-affix">
                <input id={id} className="input-field" type="text" inputMode="decimal" autoComplete="off" value={value ?? ''} placeholder="e.g. 4.5"
                    maxLength={12} onChange={(e) => onChange(e.target.value)} onBlur={onBlur}
                    aria-required={required} aria-invalid={invalid} aria-describedby={describedBy} />
                <span className="aa-affix-suf" aria-hidden="true">{unit}</span>
            </span>
            <button type="button" className="aa-btn aa-step" aria-label={`Increase by ${step}`} onClick={() => bump(step)} disabled={n !== null && n >= max}>+</button>
        </div>
    )
}

/** 2549000 -> '25,49,000' (Indian grouping). */
export function groupIndian(n) {
    const v = Math.round(Number(n))
    if (!Number.isFinite(v)) return ''
    return v.toLocaleString('en-IN')
}

/**
 * CTC: ₹ prefix, a "LPA / ₹ per year" toggle and the same amount in the other unit ("= ₹25,49,000 a year").
 * The stored value is always LPA (a plain number string); in rupee mode the box shows Indian grouping after blur.
 */
export function CtcInput({ id, value, onChange, onBlur, invalid, describedBy, required }) {
    const [mode, setMode] = useState('lpa')
    const [text, setText] = useState(value ?? '')
    const emitted = useRef(value)
    const lpaOf = (t, m) => {
        const digits = String(t ?? '').replace(/[,\s₹]/g, '')
        if (m === 'rupees' && /^\d+$/.test(digits)) return Number(digits) / 100000
        return parseNumber(t, 'lpa')
    }
    useEffect(() => {
        // follow outside changes (seeding, server values), not our own keystrokes
        if (value === emitted.current) return
        emitted.current = value
        const l = parseNumber(value, 'lpa')
        setText(mode === 'rupees' && l !== null ? groupIndian(l * 100000) : value ?? '')
    }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
    const lpa = lpaOf(text, mode)
    const emit = (t) => {
        setText(t)
        const l = lpaOf(t, mode)
        const out = mode === 'rupees' && l !== null ? fmtNum(l, 2) : t
        emitted.current = out
        onChange(out)
    }
    const switchTo = (m) => {
        if (m === mode) return
        setMode(m)
        if (lpa !== null) setText(m === 'rupees' ? groupIndian(lpa * 100000) : fmtNum(lpa, 2))
    }
    const preview = lpa ? (mode === 'lpa' ? `= ₹${groupIndian(lpa * 100000)} a year` : `= ₹${fmtNum(lpa, 2)} LPA`) : ''
    return (
        <div>
            <span className="aa-affix has-prefix">
                <span className="aa-affix-pre" aria-hidden="true">₹</span>
                <input id={id} className="input-field" type="text" inputMode="decimal" autoComplete="off" value={text} maxLength={20}
                    placeholder={mode === 'lpa' ? 'e.g. 12.5' : 'e.g. 12,50,000'}
                    onChange={(e) => emit(e.target.value)}
                    onBlur={() => { if (mode === 'rupees' && lpa !== null) setText(groupIndian(lpa * 100000)); onBlur?.() }}
                    aria-required={required} aria-invalid={invalid} aria-describedby={[describedBy, `${id}-pv`].filter(Boolean).join(' ')} />
                <span className="aa-affix-suf" aria-hidden="true">{mode === 'lpa' ? 'LPA' : '/ year'}</span>
            </span>
            <div className="aa-segmented aa-ctc-unit" role="radiogroup" aria-label="Unit">
                <button type="button" role="radio" aria-checked={mode === 'lpa'} onClick={() => switchTo('lpa')}>LPA</button>
                <button type="button" role="radio" aria-checked={mode === 'rupees'} onClick={() => switchTo('rupees')}>₹ per year</button>
            </div>
            <div id={`${id}-pv`} className="aa-preview" aria-live="polite">{preview}</div>
        </div>
    )
}

/** Days as chips (Immediate / 15 / 30 / 60 / 90) plus "Other: __ days". Value: a plain day count string. */
export function DaysChips({ id, value, onChange, onBlur, invalid, describedBy, chips = [0, 15, 30, 60, 90], zeroLabel = 'Immediate', max = 180 }) {
    const n = parseNumber(value, 'days')
    const onChip = n !== null && chips.includes(n)
    const [other, setOther] = useState(!onChip && value ? String(value) : '')
    useEffect(() => { if (value && !(n !== null && chips.includes(n))) setOther(String(value)) }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
    return (
        <div role="radiogroup" aria-labelledby={`${id}-lab`} aria-describedby={describedBy} aria-invalid={invalid}>
            <div className="aa-days-chips">
                {chips.map((c, i) => (
                    <button key={c} id={i === 0 ? id : undefined} type="button" role="radio" className="aa-opt" aria-checked={onChip && n === c} aria-pressed={onChip && n === c}
                        onClick={() => { setOther(''); onChange(String(c)); onBlur?.() }}>{c === 0 ? zeroLabel : `${c} days`}</button>
                ))}
            </div>
            <label className="aa-days-other">
                Other:
                <input className="input-field" type="text" inputMode="numeric" maxLength={10} value={other} placeholder="—" aria-label="Other, in days"
                    aria-invalid={invalid && !onChip} onChange={(e) => { setOther(e.target.value); onChange(e.target.value) }} onBlur={onBlur} />
                days <span className="aa-faint">(max {max})</span>
            </label>
        </div>
    )
}

// ── Dropdown: one collapsible, searchable picker for every list in setup ──────────────
// Collapsed it is one line (the choice, or chips for a multi-pick). Open, it is a layer over the page (nothing below
// moves) with a scrollable list of every option, and a search box when the list is long or typed text is allowed.
// options: [{value,label}] or strings. multiple: value is an array. allowOther: typed text is kept as the answer.
// loadOptions(q) -> Promise<string[]> for very long server lists (colleges).
const toOpt = (o) => (typeof o === 'string' ? { value: o, label: o } : o)
const RENDER_CAP = 400
const SHORT = 8
// a finger opens a list to look at it: focusing the search box would raise the keyboard over it
const isTouch = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches

export function Dropdown({
    id, value, onChange, options = [], multiple = false, max, placeholder = 'Choose…', searchPlaceholder = 'Type to search',
    allowOther = false, check, invalid, describedBy, onBlur, loadOptions, required, emptyHint,
}) {
    const [open, setOpen] = useState(false)
    const [q, setQ] = useState('')
    const [remote, setRemote] = useState(null)
    const [loading, setLoading] = useState(false)
    const wrap = useRef(null)
    const anchor = useRef(null)
    const listRef = useRef(null)
    const searchRef = useRef(null)
    const layer = layerStyle(useLayer(anchor, open))
    const listId = useId()
    const staticOpts = useMemo(() => options.map(toOpt), [options])
    const opts = loadOptions ? (remote || []).map(toOpt) : staticOpts
    const vals = multiple ? (Array.isArray(value) ? value : String(value || '').split(',').map((s) => s.trim()).filter(Boolean)) : []
    const labelOf = (v) => staticOpts.find((o) => o.value === v)?.label ?? opts.find((o) => o.value === v)?.label ?? v

    const hasSearch = !!loadOptions || allowOther || staticOpts.length > SHORT
    function close(back) {
        setOpen(false); setQ(''); onBlur?.()
        if (back) anchor.current?.querySelector('button')?.focus()
    }

    useEffect(() => {
        if (!open) return undefined
        const onDoc = (e) => { if (wrap.current && !wrap.current.contains(e.target)) close() }
        document.addEventListener('pointerdown', onDoc)
        const list = listRef.current
        const on = list?.querySelector('[aria-selected="true"]')
        if (on) list.scrollTop = on.offsetTop - list.offsetTop - 40
        const t = setTimeout(() => {
            if (hasSearch) { if (!isTouch() || loadOptions) searchRef.current?.focus({ preventScroll: true }) }
            else (on || list?.querySelector('button'))?.focus({ preventScroll: true })
        }, 0)
        return () => { document.removeEventListener('pointerdown', onDoc); clearTimeout(t) }
    }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

    function onKeys(e) {
        if (e.key === 'Escape' && open) { e.stopPropagation(); close(true); return }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        if (!open) { if (anchor.current?.contains(e.target)) { e.preventDefault(); setOpen(true) } return }
        const all = [...(listRef.current?.querySelectorAll('button:not(:disabled)') || [])]
        if (!all.length) return
        e.preventDefault()
        const i = all.indexOf(document.activeElement)
        if (i <= 0 && e.key === 'ArrowUp' && searchRef.current) { searchRef.current.focus(); return }
        all[Math.min(all.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus()
    }

    useEffect(() => {
        if (!loadOptions || !open) return undefined
        let live = true
        setLoading(true)
        const t = setTimeout(() => {
            Promise.resolve(loadOptions(q.trim())).then((r) => { if (live) setRemote(Array.isArray(r) ? r : []) })
                .catch(() => { if (live) setRemote([]) }).finally(() => { if (live) setLoading(false) })
        }, 200)
        return () => { live = false; clearTimeout(t) }
    }, [q, open, loadOptions])

    const needle = q.trim().toLowerCase()
    const shown = useMemo(() => {
        if (loadOptions || !needle) return opts.slice(0, RENDER_CAP)
        const ranked = rankMatches(opts.map((o) => o.label), needle, RENDER_CAP)
        return ranked.map((l) => opts.find((o) => o.label === l))
    }, [opts, needle, loadOptions])
    const full = multiple && max && vals.length >= max
    const typedOther = allowOther && q.trim() && !opts.some((o) => o.label.toLowerCase() === needle)
    const otherErr = typedOther && check ? check(q.trim()) : null

    function pick(v) {
        if (multiple) {
            const has = vals.includes(v)
            if (!has && full) return
            onChange(has ? vals.filter((x) => x !== v) : [...vals, v])
            setQ('')
        } else {
            onChange(v); close(true)
        }
    }

    const summary = multiple
        ? null
        : value ? labelOf(value) : null

    return (
        <div className={`aa-dd${open ? ' is-open' : ''}${invalid ? ' is-invalid' : ''}`} ref={wrap} onKeyDown={onKeys}
            onBlur={(e) => { if (open && e.relatedTarget && !wrap.current?.contains(e.relatedTarget)) close() }}>
            {multiple && vals.length > 0 && (
                <div className="aa-chips aa-dd-chips">
                    {vals.map((v) => (
                        <span key={v} className="aa-chip">{labelOf(v)}<button type="button" aria-label={`Remove ${labelOf(v)}`} onClick={() => { onChange(vals.filter((x) => x !== v)); onBlur?.() }}>×</button></span>
                    ))}
                </div>
            )}
            <div className="aa-dd-anchor" ref={anchor}>
            <button id={id} type="button" className="input-field aa-dd-btn" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId}
                aria-invalid={invalid || undefined} aria-required={required || undefined} aria-describedby={describedBy}
                onClick={() => { if (open) close(); else setOpen(true) }}>
                <span className={summary || (multiple && vals.length) ? 'aa-dd-val' : 'aa-dd-ph'}>
                    {multiple ? (vals.length ? `${vals.length} selected${max ? ` (max ${max})` : ''} · add more` : placeholder) : summary || placeholder}
                </span>
                <ChevronDown className="aa-dd-caret" size={16} aria-hidden="true" />
            </button>
            {open && (
                <div className="aa-dd-panel" style={layer}>
                    {hasSearch && <input ref={searchRef} className="input-field aa-dd-search" type="search" value={q} placeholder={searchPlaceholder} autoComplete="off"
                        aria-label="Search options" aria-controls={listId}
                        onChange={(e) => setQ(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key !== 'Enter') return
                            e.preventDefault(); e.stopPropagation()
                            if (shown.length === 1) pick(shown[0].value)
                            else if (typedOther && !otherErr) pick(q.trim())
                        }} />}
                    <div id={listId} ref={listRef} tabIndex={-1} className="aa-dd-list" role="listbox" aria-multiselectable={multiple || undefined}>
                        {loading && !shown.length && <div className="aa-ss-empty">Searching…</div>}
                        {!loading && !shown.length && !typedOther && <div className="aa-ss-empty">{emptyHint || (needle ? 'No match. Try fewer letters.' : 'Type to search.')}</div>}
                        {shown.map((o) => {
                            const on = multiple ? vals.includes(o.value) : o.value === value
                            return (
                                <button key={o.value} type="button" role="option" aria-selected={on} tabIndex={-1} className={`aa-dd-opt${on ? ' is-on' : ''}`}
                                    disabled={multiple && !on && full} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o.value)}>
                                    {multiple && <span className="aa-dd-box" aria-hidden="true">{on ? '✓' : ''}</span>}
                                    <span>{o.label}</span>
                                </button>
                            )
                        })}
                        {typedOther && (
                            <button type="button" role="option" aria-selected="false" tabIndex={-1} className="aa-dd-opt" disabled={!!otherErr}
                                onMouseDown={(e) => e.preventDefault()} onClick={() => pick(q.trim())}>
                                <span>Use &ldquo;{q.trim().slice(0, 60)}&rdquo;</span>
                            </button>
                        )}
                    </div>
                    {otherErr && <div className="aa-err" role="alert">{otherErr}</div>}
                    {multiple && (
                        <div className="aa-dd-foot">
                            <span className="aa-faint">{vals.length}{max ? `/${max}` : ''} selected</span>
                            <button type="button" className="aa-btn" onClick={() => close(true)}>Done</button>
                        </div>
                    )}
                    {!multiple && required === false && !!value && (
                        <div className="aa-dd-foot"><button type="button" className="aa-btn" onClick={() => { onChange(''); close(true) }}>Clear</button></div>
                    )}
                </div>
            )}
            </div>
        </div>
    )
}

/** Calendar date picker (native), value 'YYYY-MM-DD'. */
export function DateInput({ id, value, onChange, onBlur, min, max, invalid, describedBy, required }) {
    return <input id={id} className="input-field aa-date" type="date" value={value || ''} min={min} max={max}
        onChange={(e) => onChange(e.target.value)} onBlur={onBlur} aria-invalid={invalid || undefined} aria-describedby={describedBy} aria-required={required || undefined} />
}

const TITLE_SUGGESTIONS = CURRENT_TITLE_OPTIONS.map((o) => o.value)
/** Job title: free text with a typeahead of common titles. Any title is allowed. */
export function TitleCombo(props) {
    return <ListCombo maxLength={80} placeholder="e.g. Founding Engineer" {...props} options={TITLE_SUGGESTIONS} />
}

/** Tick boxes for a "select all that apply" question: only the listed options, never typed text. */
export function OptionChecks({ id, labelledBy, options, value = [], onChange, describedBy }) {
    const list = options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o))
    const toggle = (v) => onChange(list.map((o) => o.value).filter((x) => (x === v ? !value.includes(v) : value.includes(x))))
    return (
        <div id={id} role="group" aria-labelledby={labelledBy} aria-describedby={describedBy}>
            {list.map((o) => (
                <label key={o.value} className="aa-check" style={{ minHeight: 44, alignItems: 'center' }}>
                    <input type="checkbox" style={{ marginTop: 0, width: 20, height: 20 }} checked={value.includes(o.value)} onChange={() => toggle(o.value)} />
                    <span>{o.label}</span>
                </label>
            ))}
        </div>
    )
}

export { DEGREES, ORG_RE }
