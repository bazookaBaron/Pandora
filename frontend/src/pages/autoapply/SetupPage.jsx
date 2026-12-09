import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCircle2 } from 'lucide-react'
import { ErrorState, LoadingState, errorText } from '../../components/shared/states'
import { Row, Stepper } from '../../components/ui'
import { track, TRACK } from '../../lib/track'
import {
    useAnswers, useAutoApplyMe, useSaveAnswers, useSaveProfile, useUploadResume,
} from '../../lib/useAutoApply'
import { CopyButton, SETUP_LABELS, SETUP_ORDER, writeSetupStep } from './ui'
import NotifyButton from './NotifyButton'
import { toast } from '../../lib/toast'
import { ROLE_SUGGESTIONS } from '../../lib/roleSuggestions'
import {
    ANYWHERE_IN_INDIA, DEGREES, EMAIL_RE, GRAD_YEARS, GROUPS, LANGUAGES, LOCATION_OPTIONS, MATCH_LEVELS, MAX_LOCATIONS, MAX_SKILLS, MAX_TITLES,
    PHONE_CODES, PROFILE_KEYS, SCHEMA_BY_KEY, SCHOOLS, SKILLS, TITLE_OPTIONS,
    checkAnswer, closestOption, fmtNum, isRequired, maskPhoneDigits, matchLevelOf, optionsOf, softWarnings, splitOptionalErrors, splitPhone, validateProfileDraft, validateSetupAnswers,
} from '../../../lib/autoapply/setupOptions.js'
import { CompanyCombo, CtcInput, DaysChips, FieldError, ListCombo, MonthYearInput, NumberUnitInput, SearchSelect, SkillChips, TitleCombo, validateOrgName } from './inputs'

// Setup = one Stepper, 5 screens: Role -> Location -> Resume -> Your answers -> Finish.
// Every Continue saves to the server (PUT /profile, /answers), so progress survives leaving; the step id is
// also remembered on this device (ui.jsx readSetupStep) for the "Continue setup" button on the Auto Apply home.

// Errors render inline in the stepper, so skip the global error toast.
const INLINE = { meta: { inlineError: true } }
const TOTAL = SETUP_ORDER.length
// old step ids (deep links, guide CTAs, server "fix" links) -> new ones
const STEP_ALIAS = { prefs: 'role', email: 'review', consent: 'review' }
const stepNo = (id) => SETUP_ORDER.indexOf(id) + 1

const MAX_RESUME_BYTES = 5 * 1024 * 1024
const TEXT_MAX = 200

// /me may hand back either the aa_profiles row or just its `profile` jsonb.
function profileJson(me) {
    const p = me?.profile
    if (p && typeof p === 'object' && p.profile && typeof p.profile === 'object') return p.profile
    return p && typeof p === 'object' ? p : {}
}
function prefsJson(me) {
    return me?.prefs || me?.profile?.prefs || {}
}
function resumePath(me) {
    return me?.profile?.resume_path || me?.resume_path || null
}

const labelize = (k) => k.replace(/[_.]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
/** server 400s carry {error: {fields: {key: message}}} */
const serverFields = (err) => (err?.body?.error?.fields && typeof err.body.error.fields === 'object' ? err.body.error.fields : null)

// parser / bookkeeping keys: kept in the draft (and saved when they are profile fields) but never shown as inputs
const HIDDEN_DRAFT_KEYS = new Set(['source', 'suggested_answers', 'resume_path', 'resume_name', 'resume_uploaded_at', 'consent_at', 'parsed_at'])
const DATE_KEYS = new Set(['start', 'end', 'start_date', 'end_date'])
const YEAR_KEYS = new Set(['year', 'end_year', 'start_year'])
const yearOptions = () => GRAD_YEARS().map((o) => o.value)

/** One field of an experience / education entry: month-year pickers, degree + year dropdowns (each with Other), school typeahead. */
function EntryField({ group, k, i, ik, iv, item, value, errors, onChange }) {
    const fe = errors[`${k}.${i}.${ik}`]
    const fid = `draft-${k}-${i}-${ik}`
    const set = (v) => {
        const next = value.slice()
        next[i] = { ...item, [ik]: v }
        onChange(next)
    }
    const desc = fe ? `${fid}-err` : undefined
    let input
    if (DATE_KEYS.has(ik)) {
        const isEnd = ik === 'end' || ik === 'end_date'
        const legacy = iv && iv !== 'Present' && !/^\d{4}-\d{2}$/.test(iv)
        input = (
            <>
                <MonthYearInput id={fid} value={legacy ? '' : iv || ''} onChange={set} allowPresent={isEnd && group === 'experience'} invalid={!!fe} describedBy={desc} label={labelize(ik)} />
                {legacy && <div className="field-hint">We read &ldquo;{String(iv).slice(0, 30)}&rdquo;. Pick the month and year to confirm.</div>}
            </>
        )
    } else if (group === 'education' && ik === 'degree') {
        input = <SearchSelect id={fid} allowOther value={iv || ''} onChange={set} options={DEGREES.map((d) => ({ value: d, label: d }))} invalid={!!fe} describedBy={desc} placeholder="Search degree"
            check={(t) => validateOrgName(t, { min: 2, max: 80, label: 'degree' })} />
    } else if (group === 'education' && YEAR_KEYS.has(ik)) {
        const ys = yearOptions()
        input = (
            <select id={fid} className="input-field provider-select" value={iv ?? ''} aria-invalid={!!fe} aria-describedby={desc} onChange={(e) => set(e.target.value)}>
                <option value="">Year</option>
                {iv && !ys.includes(String(iv)) && <option value={iv}>{iv}</option>}
                {ys.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
        )
    } else if (group === 'education' && (ik === 'school' || ik === 'institution')) {
        input = <ListCombo id={fid} value={iv ?? ''} onChange={set} options={SCHOOLS} maxLength={120} invalid={!!fe} describedBy={desc} placeholder="Search or type your college" />
    } else if (group === 'experience' && ik === 'company') {
        input = <CompanyCombo id={fid} value={iv ?? ''} onChange={set} maxLength={120} invalid={!!fe} describedBy={desc} />
    } else if (group === 'experience' && ik === 'title') {
        input = <ListCombo id={fid} value={iv ?? ''} onChange={set} options={ROLE_SUGGESTIONS} maxLength={120} invalid={!!fe} describedBy={desc} placeholder="Search or type your title" />
    } else {
        input = <input id={fid} className="input-field" value={iv ?? ''} maxLength={ik === 'description' ? 2000 : TEXT_MAX} aria-invalid={!!fe} aria-describedby={desc} onChange={(e) => set(e.target.value)} />
    }
    return (
        <div className={`aa-field${fe ? ' is-invalid' : ''}`}>
            <label className="field-label" htmlFor={fid}>
                {labelize(ik)}{group === 'experience' && (ik === 'title' || ik === 'company') && <span className="aa-req" aria-hidden> *</span>}
            </label>
            {input}
            <FieldError id={`${fid}-err`} msg={fe} />
        </div>
    )
}

function DraftField({ k, value, onChange, errors }) {
    const id = `draft-${k}`
    const err = errors[k]
    if (k === 'skills' && Array.isArray(value)) {
        const names = value.map((x) => (typeof x === 'string' ? x : x?.name)).filter(Boolean)
        return (
            <div className={`aa-field${err ? ' is-invalid' : ''}`}>
                <span className="field-label" id={`${id}-lab`}>Skills<span className="aa-req" aria-hidden> *</span></span>
                <SkillChips id={id} values={names} onChange={onChange} options={SKILLS} max={MAX_SKILLS} invalid={!!err} describedBy={err ? `${id}-err` : undefined} />
                <FieldError id={`${id}-err`} msg={err} />
            </div>
        )
    }
    if (k === 'languages' && Array.isArray(value)) {
        const names = value.map((x) => (typeof x === 'string' ? x : x?.name)).filter(Boolean)
        return (
            <div className={`aa-field${err ? ' is-invalid' : ''}`}>
                <span className="field-label" id={`${id}-lab`}>Languages</span>
                <SkillChips id={id} values={names} onChange={onChange} options={LANGUAGES} max={20} invalid={!!err} describedBy={err ? `${id}-err` : undefined} />
                <FieldError id={`${id}-err`} msg={err} />
            </div>
        )
    }
    if (Array.isArray(value) && value.every((v) => typeof v !== 'object' || v === null)) {
        return (
            <div className={`aa-field${err ? ' is-invalid' : ''}`}>
                <label className="field-label" htmlFor={id}>{labelize(k)}</label>
                <textarea id={id} className="input-field" rows={3} maxLength={4000} value={value.join('\n')} aria-invalid={!!err} aria-describedby={`${id}-hint${err ? ` ${id}-err` : ''}`}
                    onChange={(e) => onChange(e.target.value.split('\n').map((s) => s.trim().slice(0, 500)).filter(Boolean))} />
                <div id={`${id}-hint`} className="field-hint">One per line.</div>
                <FieldError id={`${id}-err`} msg={err} />
            </div>
        )
    }
    if (Array.isArray(value)) {
        return (
            <fieldset className="aa-field" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="field-label">{labelize(k)}</legend>
                <FieldError id={`${id}-err`} msg={err} />
                <div className="aa-stack">
                    {value.map((item, i) => (
                        <div key={i} className="aa-card" style={{ padding: 12, background: 'var(--surface)' }}>
                            <div className="aa-grid-2">
                                {Object.entries(item || {}).filter(([, v]) => typeof v !== 'object' || v === null).map(([ik, iv]) => (
                                    <EntryField key={ik} group={k} k={k} i={i} ik={ik} iv={iv} item={item} value={value} errors={errors} onChange={onChange} />
                                ))}
                            </div>
                        </div>
                    ))}
                </div>
            </fieldset>
        )
    }
    return null   // single values are confirmed in ReadValues and their setup dropdowns, not typed here
}

// Single values the parser read, and the setup control each one fills (confirmed there, in its dropdown).
const READ_AS = {
    name: 'Name', first_name: 'First name', last_name: 'Last name', phone: 'Mobile number', city: 'City', location: 'City',
    state: 'State', country: 'Country', linkedin: 'LinkedIn URL', github: 'GitHub or portfolio URL', website: 'Website',
    total_experience_years: 'Total experience', current_title: 'Current job title', current_company: 'Current employer', headline: 'Headline',
}
const isScalar = (v) => v !== null && v !== undefined && typeof v !== 'object' && String(v).trim() !== ''

/** What the resume gave us, read-only: each value is mapped into its dropdown in Role / Your answers, where you confirm it. */
function ReadValues({ draft }) {
    const rows = Object.entries(draft || {}).filter(([k, v]) => !HIDDEN_DRAFT_KEYS.has(k) && isScalar(v) && k !== 'summary' && k !== 'email')
    if (!rows.length) return null
    return (
        <div className="aa-field">
            <span className="field-label">We read</span>
            <dl className="aa-readlist">
                {rows.map(([k, v]) => (
                    <div key={k}>
                        <dt>{READ_AS[k] || labelize(k)}</dt>
                        <dd>{String(v).slice(0, 120)}</dd>
                    </div>
                ))}
            </dl>
            <div className="field-hint">We put these into your answers. You confirm each one there.</div>
        </div>
    )
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const pad2 = (n) => String(n).padStart(2, '0')

// Date of birth as Day / Month / Year selects (forms ask for each separately). Stored as YYYY-MM-DD once complete.
function DmyInput({ id, value, onChange, invalid, describedBy }) {
    const [y0, m0, d0] = /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value.split('-') : ['', '', '']
    const [parts, setParts] = useState({ d: d0, m: m0, y: y0 })
    useEffect(() => { if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) { const [y, m, d] = value.split('-'); setParts({ d, m, y }) } }, [value])
    const nowY = new Date().getFullYear()
    const years = Array.from({ length: 65 }, (_, i) => String(nowY - 16 - i))
    const set = (k) => (e) => {
        const next = { ...parts, [k]: e.target.value }
        setParts(next)
        onChange(next.d && next.m && next.y ? `${next.y}-${next.m}-${next.d}` : '')
    }
    const common = { className: 'input-field provider-select', 'aria-invalid': invalid, 'aria-describedby': describedBy }
    return (
        <div className="aa-dmy" role="group" aria-labelledby={`${id}-lab`}>
            <select id={id} {...common} aria-label="Day" value={parts.d} onChange={set('d')}>
                <option value="">Day</option>
                {Array.from({ length: 31 }, (_, i) => pad2(i + 1)).map((d) => <option key={d} value={d}>{Number(d)}</option>)}
            </select>
            <select {...common} aria-label="Month" value={parts.m} onChange={set('m')}>
                <option value="">Month</option>
                {MONTHS.map((m, i) => <option key={m} value={pad2(i + 1)}>{m}</option>)}
            </select>
            <select {...common} aria-label="Year" value={parts.y} onChange={set('y')}>
                <option value="">Year</option>
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
        </div>
    )
}

function YesNo({ id, value, onChange, options, invalid, describedBy }) {
    return (
        <div className="aa-segmented" role="radiogroup" aria-labelledby={`${id}-lab`} aria-invalid={invalid} aria-describedby={describedBy} id={id}>
            {options.map((o) => (
                <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>
            ))}
        </div>
    )
}

function MultiPick({ id, value, onChange, options, max, joiner = ', ', describedBy }) {
    const picked = String(value || '').split(',').map((s) => s.trim()).filter(Boolean)
    const toggle = (v) => {
        const next = picked.includes(v) ? picked.filter((x) => x !== v) : [...picked, v]
        onChange(next.join(joiner))
    }
    return (
        <div className="aa-multi-opts" role="group" aria-labelledby={`${id}-lab`} aria-describedby={describedBy} id={id}>
            {options.map((o) => {
                const on = picked.includes(o.value)
                return (
                    <button key={o.value} type="button" className="aa-opt" aria-pressed={on} disabled={!on && max && picked.length >= max} onClick={() => toggle(o.value)}>
                        {o.label}
                    </button>
                )
            })}
        </div>
    )
}

/** Mobile number: country-code dropdown + digits only. Value: '+<code> <digits>' ('' while no digits), normalised on save. */
function PhoneInput({ id, value, onChange, onBlur, invalid, describedBy, required }) {
    const parts = splitPhone(value)
    const [cc, setCc] = useState(parts.cc)
    useEffect(() => { if (value) setCc(splitPhone(value).cc) }, [value])
    const digits = value ? parts.digits : ''
    const emit = (code, d) => onChange(d ? `+${code} ${d}` : '')
    const code = PHONE_CODES.find((c) => c.cc === cc) || PHONE_CODES[0]
    return (
        <div className="aa-phone">
            <select className="input-field provider-select" aria-label="Country code" value={cc}
                onChange={(e) => { setCc(e.target.value); emit(e.target.value, digits); onBlur() }}>
                {PHONE_CODES.map((c) => <option key={c.cc} value={c.cc}>{c.label}</option>)}
            </select>
            <input id={id} className="input-field" type="tel" inputMode="numeric" autoComplete="tel-national" value={maskPhoneDigits(cc, digits)}
                maxLength={15} placeholder={code.cc === '91' ? '98765 43210' : 'Digits only'}
                onChange={(e) => emit(cc, e.target.value.replace(/\D/g, '').replace(/^0/, '').slice(0, 11))} onBlur={onBlur}
                aria-required={required} aria-invalid={invalid} aria-describedby={describedBy} />
        </div>
    )
}

function AnswerInput({ q, value, values, onChange, onBlur, error, warning }) {
    const id = `ans-${q.key}`
    // a conditional question (requiredIf) shows * only while it is switched on
    const req = isRequired(q, values || {})
    const describedBy = [q.help && `${id}-help`, error && `${id}-err`, !error && warning && `${id}-warn`].filter(Boolean).join(' ') || undefined
    const options = q.options || []
    let input
    const isChips = q.type === 'number' && q.unit === 'days'
    if (q.type === 'number' && q.unit === 'years') {
        input = <NumberUnitInput id={id} value={value ?? ''} onChange={onChange} onBlur={onBlur} required={req} invalid={!!error} describedBy={describedBy} min={q.min} max={q.max} step={q.step || 0.5} />
    } else if (q.type === 'number' && q.unit === 'lpa') {
        input = <CtcInput id={id} value={value ?? ''} onChange={onChange} onBlur={onBlur} required={req} invalid={!!error} describedBy={describedBy} />
    } else if (isChips) {
        input = <DaysChips id={id} value={value ?? ''} onChange={onChange} onBlur={onBlur} invalid={!!error} describedBy={describedBy} chips={q.chips} max={q.max}
            zeroLabel={q.key === 'facts.earliest_start_days' ? 'Immediately' : 'Immediate'} />
    } else if (q.type === 'number') {
        input = <input id={id} className="input-field" type="text" inputMode="decimal" value={value ?? ''} onChange={(e) => onChange(e.target.value)} onBlur={onBlur}
            aria-required={req} aria-invalid={!!error} aria-describedby={describedBy} />
    } else if (q.suggest === 'titles') {
        input = <TitleCombo id={id} value={value ?? ''} onChange={onChange} onBlur={onBlur} invalid={!!error} describedBy={describedBy} />
    } else if (q.suggest === 'degrees') {
        input = <ListCombo id={id} value={value ?? ''} onChange={onChange} onBlur={onBlur} options={DEGREES} maxLength={q.max || 80} placeholder="Search or type your degree" invalid={!!error} describedBy={describedBy} />
    } else if (q.type === 'yesno') {
        input = <YesNo id={id} value={value} onChange={(v) => { onChange(v); onBlur() }} options={options} invalid={!!error} describedBy={describedBy} />
    } else if (q.type === 'multiselect') {
        input = <MultiPick id={id} value={value} onChange={(v) => { onChange(v); onBlur() }} options={options} max={q.maxItems} joiner={q.joiner} describedBy={describedBy} />
    } else if (q.type === 'select' && (q.allowOther || (!q.numeric && options.length > 12))) {
        input = (
            <SearchSelect id={id} value={value ?? ''} onChange={onChange} onBlur={onBlur} options={options} required={req} invalid={!!error} describedBy={describedBy}
                allowOther={!!q.allowOther} placeholder={`Search ${q.label.toLowerCase()}`}
                check={(t) => checkAnswer(q, t).ok ? null : checkAnswer(q, t).message} />
        )
    } else if (q.type === 'select') {
        input = (
            <select id={id} className="input-field provider-select" value={value ?? ''} onChange={(e) => { onChange(e.target.value); onBlur() }}
                aria-required={req} aria-invalid={!!error} aria-describedby={describedBy}>
                <option value="">Choose…</option>
                {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
        )
    } else if (q.type === 'date' && q.widget === 'dmy') {
        input = <DmyInput id={id} value={value} onChange={(v) => { onChange(v); if (v) onBlur() }} invalid={!!error} describedBy={describedBy} />
    } else if (q.type === 'date') {
        input = <input id={id} className="input-field" type="date" value={value ?? ''} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} aria-invalid={!!error} aria-describedby={describedBy} />
    } else if (q.suggest === 'schools') {
        input = <ListCombo id={id} value={value ?? ''} onChange={onChange} onBlur={onBlur} options={SCHOOLS} maxLength={q.max || 120} placeholder="Search or type your college" invalid={!!error} describedBy={describedBy} />
    } else if (q.suggest === 'companies') {
        input = <CompanyCombo id={id} value={value ?? ''} onChange={onChange} onBlur={onBlur} maxLength={q.max || 80} invalid={!!error} describedBy={describedBy} />
    } else if (q.widget === 'phone') {
        input = <PhoneInput id={id} value={value ?? ''} onChange={onChange} onBlur={onBlur} required={req} invalid={!!error} describedBy={describedBy} />
    } else {
        const isUrl = /linkedin|github|website/.test(q.key)
        input = (
            <input id={id} className="input-field" value={value ?? ''}
                onChange={(e) => onChange(q.digits ? e.target.value.replace(/\D/g, '') : e.target.value)}
                onBlur={() => {
                    if (isUrl && value) { const r = checkAnswer(q, value); if (r.ok && r.value !== value) onChange(r.value) }
                    onBlur()
                }}
                type={isUrl ? 'url' : 'text'} inputMode={isUrl ? 'url' : q.inputMode || undefined}
                autoComplete={q.key === 'fields.first_name' ? 'given-name' : q.key === 'fields.last_name' ? 'family-name' : q.key === 'fields.postal_code' ? 'postal-code' : q.key === 'fields.address_line1' ? 'address-line1' : 'off'}
                maxLength={q.max || TEXT_MAX} placeholder={q.placeholder}
                aria-required={req} aria-invalid={!!error} aria-describedby={describedBy} />
        )
    }
    return (
        <div className={`aa-field${error ? ' is-invalid' : ''}`}>
            <span className="field-label" id={`${id}-lab`}>
                {q.type === 'yesno' || q.type === 'multiselect' || q.widget === 'dmy' || isChips
                    ? q.label
                    : <label htmlFor={id}>{q.label}</label>}
                {req && <span className="aa-req" aria-hidden> *</span>}
            </span>
            {input}
            {q.help && <div id={`${id}-help`} className="field-hint">{q.help}</div>}
            <FieldError id={`${id}-err`} msg={error} />
            {!error && warning && <div id={`${id}-warn`} className="aa-warn" role="status">{warning}</div>}
        </div>
    )
}

/** A parsed / default value -> the stored form of that question ('' when it does not fit). Dropdowns take the closest option. */
const firstOption = (q, raw) => {
    if (raw === null || raw === undefined || raw === '') return ''
    const r = checkAnswer(q, raw)
    if (r.ok) return r.value
    if (q.type === 'select') return closestOption(optionsOf(q), raw)?.value || ''
    return ''
}

/** Pre-fill empty answers from the parsed resume draft (and its suggested_answers), the old Role-step employer and the question defaults. */
function seedAnswers(saved, draft, questions, prefs = {}) {
    const base = { ...(saved || {}) }
    // answers saved before a field became a dropdown ('2549000', 'Software Engineer 2'): snap to the closest option
    // (blank when none fits) so the field shows a pickable value instead of a stuck error
    for (const [key, raw] of Object.entries(base)) {
        const q = SCHEMA_BY_KEY.get(key)
        if (!q || raw === null || raw === undefined || raw === '') continue
        // typed numbers: legacy dropdown values ('Fresher (0)', '120', '200') show as their plain number
        if (q.type === 'number') { const r = checkAnswer(q, raw); if (r.ok) base[key] = r.value; continue }
        if (q.type !== 'select' || q.allowOther) continue
        if (!checkAnswer(q, raw).ok) base[key] = firstOption(q, raw)
    }
    // the employer used to be asked on the Role step too (prefs.current_employer): one answer now
    if (!base['fields.current_company'] && prefs.current_employer) {
        const v = firstOption(SCHEMA_BY_KEY.get('fields.current_company'), prefs.current_employer)
        if (v) base['fields.current_company'] = v
    }
    const d = draft || {}
    const sg = d.suggested_answers && typeof d.suggested_answers === 'object' ? d.suggested_answers : {}
    const setIf = (key, raw) => {
        const q = SCHEMA_BY_KEY.get(key)
        if (q && !base[key] && raw) { const v = firstOption(q, raw); if (v) base[key] = v }
    }
    const parts = String(d.name || '').trim().split(/\s+/).filter(Boolean)
    const first = d.first_name || parts[0]
    setIf('fields.first_name', first)
    setIf('fields.last_name', d.last_name || parts.slice(1).join(' '))
    setIf('fields.preferred_name', first)
    setIf('fields.phone', d.phone)
    setIf('fields.linkedin', d.linkedin)
    setIf('fields.github', d.github)
    setIf('fields.website', d.website)
    const loc = String(d.location || d.city || '').split(',')[0].trim()
    setIf('fields.city', d.city || loc)
    setIf('fields.state', d.state)
    const job = (Array.isArray(d.experience) ? d.experience : []).find((e) => e && typeof e === 'object') || {}
    setIf('fields.current_company', d.current_company || job.company)
    setIf('fields.current_title', d.current_title || job.title)
    const ed = (Array.isArray(d.education) ? d.education : []).find((e) => e && typeof e === 'object') || {}
    setIf('fields.school', ed.school || ed.institution || sg['fields.school'])
    setIf('fields.degree', ed.degree || sg['fields.degree'])
    setIf('facts.graduation_year', ed.end_year || ed.year || sg['facts.graduation_year'])
    // years keep one decimal (a parsed 4.5 stays 4.5)
    const yrs = Number(d.total_experience_years ?? sg['facts.total_experience_years'])
    if (Number.isFinite(yrs) && yrs >= 0) {
        const y = fmtNum(Math.min(50, yrs), 1)
        setIf('facts.total_experience_years', y)
        setIf('facts.relevant_experience_years', y)
    }
    for (const q of questions) {
        if (!base[q.key] && q.default != null) base[q.key] = firstOption(SCHEMA_BY_KEY.get(q.key) || q, q.default)
    }
    return base
}

function TitlePicker({ values, onChange }) {
    const [text, setText] = useState('')
    const needle = text.trim().toLowerCase()
    const matches = TITLE_OPTIONS.filter((o) => !values.includes(o.value) && (!needle || o.label.toLowerCase().includes(needle))).slice(0, needle ? 30 : 18)
    const full = values.length >= MAX_TITLES
    return (
        <div className="aa-field">
            <label className="field-label" htmlFor="pf-titles">Job titles<span className="aa-req" aria-hidden> *</span> <span className="aa-faint">({values.length}/{MAX_TITLES})</span></label>
            {values.length > 0 && (
                <div className="aa-chips" style={{ marginBottom: 8 }} aria-label="Chosen job titles">
                    {values.map((v) => (
                        <span key={v} className="aa-chip">{v}<button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}>×</button></span>
                    ))}
                </div>
            )}
            <input id="pf-titles" type="search" className="input-field" value={text} maxLength={60} autoComplete="off" disabled={full}
                placeholder={full ? `Up to ${MAX_TITLES} titles` : 'Search roles, e.g. backend, analyst, product'} onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}
                aria-describedby="pf-titles-hint" aria-controls="pf-titles-opts" />
            <div id="pf-titles-hint" className="field-hint">Up to {MAX_TITLES}. Variants (SDE, Developer) are included.</div>
            {!full && (
                <div id="pf-titles-opts" className="aa-multi-opts" role="group" aria-label="Matching roles" style={{ marginTop: 8 }}>
                    {matches.map((o) => (
                        <button key={o.value} type="button" className="aa-opt" aria-pressed="false" onClick={() => { onChange([...values, o.value]); setText('') }}>+ {o.label}</button>
                    ))}
                    {matches.length === 0 && <span className="aa-faint">No role matches “{text.trim()}”. Try a shorter word.</span>}
                </div>
            )}
        </div>
    )
}

function LocationPicker({ values, onChange }) {
    const toggle = (v) => onChange(values.includes(v) ? values.filter((x) => x !== v) : [...values, v])
    return (
        <div className="aa-field">
            <span className="field-label" id="pf-locs-lab">Locations<span className="aa-req" aria-hidden> *</span> <span className="aa-faint">({values.length}/{MAX_LOCATIONS})</span></span>
            <div className="aa-multi-opts" role="group" aria-labelledby="pf-locs-lab" aria-describedby="pf-locs-hint">
                {LOCATION_OPTIONS.map((o) => {
                    const on = values.includes(o.value)
                    return <button key={o.value} type="button" className="aa-opt" aria-pressed={on} disabled={!on && values.length >= MAX_LOCATIONS} onClick={() => toggle(o.value)}>{o.label}</button>
                })}
            </div>
            <div id="pf-locs-hint" className="field-hint">&ldquo;Anywhere in India&rdquo; matches every city.</div>
        </div>
    )
}

// saved prefs may hold values from the old free-text inputs: keep only list values (canonical casing)
const keepListed = (list, options) => (Array.isArray(list) ? list : [])
    .map((v) => options.find((o) => o.value.toLowerCase() === String(v).toLowerCase() || o.label.toLowerCase() === String(v).toLowerCase())?.value)
    .filter((v, i, a) => v && a.indexOf(v) === i)

/** default location suggestion: the resume's city (when it is in the list) + Anywhere in India */
function suggestLocations(me) {
    const p = profileJson(me)
    const city = String(p.city || p.location || '').split(',')[0].trim()
    const hit = keepListed([city], LOCATION_OPTIONS)
    return [...hit, ANYWHERE_IN_INDIA].filter((v, i, a) => a.indexOf(v) === i)
}

function prefsState(p, me) {
    const titles = keepListed(p.titles, TITLE_OPTIONS).slice(0, MAX_TITLES)
    const locs = keepListed(p.locations, LOCATION_OPTIONS)
    return {
        titles,
        locations: locs.length ? locs : suggestLocations(me),
        match_level: matchLevelOf(p),
    }
}

const noteText = (e) => (e ? (e.code === 'consent_required' ? `${errorText(e)} Tick the consent box below.` : errorText(e)) : null)

// ── Steps 1 + 2: role and location (both write prefs; each Continue saves the whole prefs object) ──
function usePrefsForm(me) {
    const save = useSaveProfile(INLINE)
    const [st, setSt] = useState(() => prefsState(prefsJson(me), me))
    const [note, setNote] = useState(null)
    const [serverErr, setServerErr] = useState({})
    const [tried, setTried] = useState(false)
    // Until the user edits, follow /me: the cached copy may be stale on mount and a background refetch brings the saved values.
    const dirty = useRef(false)
    const edit = (k) => (v) => { dirty.current = true; setSt((s) => ({ ...s, [k]: v })) }
    const prefsKey = JSON.stringify(prefsJson(me))
    useEffect(() => {
        if (dirty.current) return
        setSt(prefsState(JSON.parse(prefsKey), me))
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [prefsKey])

    const errors = {}
    if (!st.titles.length) errors.titles = 'Pick at least one job title.'
    if (!st.locations.length) errors.locations = 'Pick at least one location.'

    function submit(keys, onDone, extraErrors = {}) {
        setNote(null)
        setTried(true)
        if (keys.some((k) => errors[k] || extraErrors[k])) return
        save.mutate({
            prefs: { titles: st.titles, locations: st.locations, match_level: st.match_level },
        }, {
            onSuccess: () => onDone(),
            onError: (error) => { setServerErr(serverFields(error) || {}); setNote(error) },
        })
    }
    const err = (k) => serverErr[`prefs.${k}`] || (dirty.current || tried ? errors[k] : null)
    const firstErr = (keys) => keys.map((k) => err(k)).find(Boolean) || null
    return { st, edit, err, firstErr, submit, busy: save.isPending, note, tried }
}

const LEVEL_INDEX = Object.fromEntries(MATCH_LEVELS.map((l, i) => [l.value, i]))

/** 3-stop slider, Low / Medium / High (prefs.match_level). */
function MatchSlider({ value, onChange }) {
    const i = LEVEL_INDEX[value] ?? 0
    const level = MATCH_LEVELS[i]
    return (
        <div className="aa-field">
            <label className="field-label" htmlFor="pf-match">Match</label>
            <input id="pf-match" type="range" className="aa-range" min={0} max={MATCH_LEVELS.length - 1} step={1} value={i}
                aria-valuetext={`${level.label}: ${level.help}`} aria-describedby="pf-match-hint"
                onChange={(e) => onChange(MATCH_LEVELS[Number(e.target.value)].value)} />
            <div className="aa-range-stops" aria-hidden="true">
                {MATCH_LEVELS.map((l) => (
                    <button key={l.value} type="button" tabIndex={-1} className={l.value === level.value ? 'is-on' : ''} onClick={() => onChange(l.value)}>{l.label}</button>
                ))}
            </div>
            <div id="pf-match-hint" className="field-hint">{level.help} Broader matching finds more jobs and fills your pack faster.</div>
        </div>
    )
}

const YOE_KEY = 'facts.total_experience_years'

function RoleStep({ me, onNext, draft }) {
    const f = usePrefsForm(me)
    const answersQ = useAnswers()
    const saveAns = useSaveAnswers(INLINE)
    const [yoe, setYoe] = useState(null)        // null = not edited: follow the saved answer / the resume
    const [ansErr, setAnsErr] = useState(null)
    const yq = SCHEMA_BY_KEY.get(YOE_KEY)
    const saved = answersQ.data?.answers?.[YOE_KEY] ?? ''
    const parsed = draft && draft.total_experience_years !== undefined && Number.isFinite(Number(draft.total_experience_years))
        ? fmtNum(Math.min(50, Number(draft.total_experience_years)), 1) : ''
    const savedShown = saved ? (checkAnswer(yq, saved).ok ? checkAnswer(yq, saved).value : saved) : ''
    const yoeVal = yoe ?? (savedShown || firstOption(yq, parsed))
    const yoeCheck = checkAnswer(yq, yoeVal)
    const yoeErr = !String(yoeVal).trim() ? 'Enter your total experience in years (0 if you are a fresher).' : !yoeCheck.ok ? yoeCheck.message : null
    const keys = ['titles', 'yoe']
    const shownYoeErr = f.tried ? yoeErr : null

    function next() {
        setAnsErr(null)
        f.submit(keys, () => {
            if (String(yoeCheck.value) === String(saved)) { onNext(); return }
            saveAns.mutate({ [YOE_KEY]: yoeCheck.value }, {
                onSuccess: () => onNext(),
                onError: (error) => setAnsErr(serverFields(error)?.[YOE_KEY] || errorText(error)),
            })
        }, { yoe: yoeErr })
    }
    return (
        <Stepper step={stepNo('role')} total={TOTAL} title="Role" hint="The jobs you want and your experience."
            onNext={next} busy={f.busy || saveAns.isPending} error={noteText(f.note) || ansErr || f.firstErr(['titles']) || shownYoeErr}>
            <div className="aa-stack" style={{ gap: 18 }}>
                <TitlePicker values={f.st.titles} onChange={f.edit('titles')} />
                <div className={`aa-field${shownYoeErr ? ' is-invalid' : ''}`}>
                    <label className="field-label" htmlFor="pf-yoe">Total experience<span className="aa-req" aria-hidden> *</span></label>
                    <NumberUnitInput id="pf-yoe" value={yoeVal} onChange={setYoe} required invalid={!!shownYoeErr} min={yq.min} max={yq.max} step={yq.step || 0.5}
                        describedBy={['pf-yoe-hint', shownYoeErr && 'pf-yoe-err'].filter(Boolean).join(' ')} />
                    <div id="pf-yoe-hint" className="field-hint">{parsed && !saved && yoe === null ? 'From your resume. Check it.' : 'In years, e.g. 4.5. 0 if you are a fresher.'}</div>
                    <FieldError id="pf-yoe-err" msg={shownYoeErr} />
                </div>
                <MatchSlider value={f.st.match_level} onChange={f.edit('match_level')} />
            </div>
        </Stepper>
    )
}

function LocationStep({ me, onNext, onBack }) {
    const f = usePrefsForm(me)
    const keys = ['titles', 'locations']
    return (
        <Stepper step={stepNo('location')} total={TOTAL} title="Location" hint="Pick up to 10 places."
            onBack={onBack} onNext={() => f.submit(keys, onNext)} busy={f.busy} error={noteText(f.note) || f.firstErr(keys)}>
            <LocationPicker values={f.st.locations} onChange={f.edit('locations')} />
        </Stepper>
    )
}

// ── Step 3: resume ─────────────────────────────────────────────────
function ResumeStep({ me, onNext, onBack, draft, setDraft }) {
    const upload = useUploadResume(INLINE)
    const save = useSaveProfile(INLINE)
    const [fileErr, setFileErr] = useState('')
    const [note, setNote] = useState(null)
    const [justRead, setJustRead] = useState(false)
    const onFile = me ? resumePath(me) : null

    function pick(e) {
        const f = e.target.files?.[0]
        setFileErr('')
        setNote(null)
        if (!f) return
        if (!/\.(pdf|docx)$/i.test(f.name)) { setFileErr('Upload a PDF or DOCX file.'); return }
        if (f.size > MAX_RESUME_BYTES) { setFileErr('That file is over 5 MB.'); return }
        upload.mutate(f, {
            onSuccess: (res) => { setDraft(res?.parsed || {}); setJustRead(true) },
            onError: (err) => setFileErr(errorText(err)),
        })
    }

    const entries = Object.entries(draft || {})
    // skills and every past job's title + company are what forms ask for; the worker reads them from here
    const withSkills = entries.length && draft.skills === undefined ? { ...draft, skills: [] } : draft
    const errors = entries.length ? validateProfileDraft(withSkills || {}, { strict: true }) : {}
    const shown = (entries.length ? [...entries, ...(draft.skills === undefined ? [['skills', []]] : []), ...(draft.languages === undefined ? [['languages', []]] : [])] : entries)
        .filter(([k, v]) => !HIDDEN_DRAFT_KEYS.has(k) && (Array.isArray(v) || k === 'skills' || k === 'languages'))
    const nErr = Object.keys(errors).length
    const [firstKey, firstMsg] = Object.entries(errors)[0] || []

    function next() {
        setNote(null)
        if (!onFile && !entries.length) return
        if (!entries.length) { onNext(); return }
        if (nErr) return
        const known = Object.fromEntries(Object.entries(draft).filter(([key]) => PROFILE_KEYS.has(key)))
        save.mutate({ profile: known }, { onSuccess: () => onNext(), onError: (error) => setNote(error) })
    }

    // name the first problem, so it is never an unexplained "1 item to fix"
    const fixMsg = nErr ? `${nErr} item${nErr === 1 ? '' : 's'} to fix in what we read: ${labelize(String(firstKey).replace(/\.(\d+)\./, ' $1 '))} - ${firstMsg}` : null
    return (
        <Stepper step={stepNo('resume')} total={TOTAL} title="Resume" hint="PDF or DOCX, up to 5 MB."
            onBack={onBack} onNext={next} canNext={!!(onFile || entries.length) && !upload.isPending} busy={save.isPending}
            error={fileErr || noteText(note) || fixMsg}>
            <div className="aa-stack">
                <div className="aa-row">
                    <label className="aa-btn is-primary aa-upload" htmlFor="aa-resume-file" style={{ cursor: upload.isPending ? 'wait' : 'pointer' }}>
                        {upload.isPending ? 'Reading resume…' : onFile ? 'Replace resume' : 'Upload resume'}
                    </label>
                    <input id="aa-resume-file" type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                        className="aa-sr" onChange={pick} disabled={upload.isPending} />
                    {onFile && !upload.isPending && <span className="aa-ok-line"><CheckCircle2 size={16} aria-hidden="true" /> On file</span>}
                </div>
                {(shown.length > 0 || entries.some(([k, v]) => !HIDDEN_DRAFT_KEYS.has(k) && isScalar(v))) && (
                    <details className="aa-more" open={justRead || nErr > 0}>
                        <summary>Check what we read{nErr ? ` · ${nErr} to fix` : ''}</summary>
                        <div className="aa-stack" style={{ marginTop: 10 }}>
                            <ReadValues draft={draft} />
                            <p className="aa-muted" style={{ margin: 0 }}>Each job needs a title and company. Add your skills.</p>
                            {shown.map(([k, v]) => (
                                <DraftField key={k} k={k} value={v} errors={errors} onChange={(nv) => setDraft({ ...draft, [k]: nv })} />
                            ))}
                        </div>
                    </details>
                )}
            </div>
        </Stepper>
    )
}

// ── Step 4: your answers, one group per screen ──────────────────
function AnswersStep({ me, onNext, onBack, draft }) {
    const answersQ = useAnswers()
    const save = useSaveAnswers(INLINE)
    const [params] = useSearchParams()
    const [values, setValues] = useState(null)
    const [touched, setTouched] = useState({})
    const [serverErr, setServerErr] = useState({})
    const [note, setNote] = useState(null)
    const [clearedNote, setClearedNote] = useState(null)
    const [g, setG] = useState(null)
    // the Role step asks its own questions (step: 'role'): not repeated here
    const questions = useMemo(() => (answersQ.data?.questions || []).filter((q) => SCHEMA_BY_KEY.has(q.key) && q.step !== 'role'), [answersQ.data])
    const groups = useMemo(() => GROUPS.map((name) => ({ name, list: questions.filter((q) => q.group === name) })).filter((x) => x.list.length), [questions])
    const { values: clean, errors } = useMemo(() => validateSetupAnswers(values || {}), [values])
    const warnings = useMemo(() => softWarnings(values || {}), [values])
    const focusField = params.get('field')

    // seed once, then open the group of ?field= (a "Fix" link), else the first group with something missing
    useEffect(() => {
        if (!answersQ.data || values !== null) return
        const seeded = seedAnswers(answersQ.data.answers, draft, questions, prefsJson(me))
        setValues(seeded)
        const { errors: e0 } = validateSetupAnswers(seeded)
        const byField = focusField ? groups.findIndex((x) => x.list.some((q) => q.key === focusField)) : -1
        const firstOpen = groups.findIndex((x) => x.list.some((q) => e0[q.key]))
        setG(byField >= 0 ? byField : Math.max(0, firstOpen))
    }, [answersQ.data, draft, questions, groups, values, focusField])
    useEffect(() => {
        if (!focusField || g === null) return
        const el = document.getElementById(`ans-${focusField}`)
        if (el) { el.scrollIntoView({ block: 'center' }); el.focus?.() }
    }, [focusField, g])

    if (answersQ.isLoading || (answersQ.data && values === null)) return <LoadingState label="Loading questions…" />
    if (answersQ.isError) return <ErrorState err={answersQ.error} onRetry={() => answersQ.refetch()} title="Could not load questions" />
    if (!groups.length) {
        // never a way past: the questions failed to arrive, so nothing can be saved yet
        return (
            <Stepper step={stepNo('answers')} total={TOTAL} title="Your answers" onBack={onBack} onNext={() => answersQ.refetch()} canNext={!answersQ.isFetching}
                nextLabel="Try again" error="The questions did not load. Try again.">
                <p className="aa-muted">We could not load the questions.</p>
            </Stepper>
        )
    }

    const gi = Math.min(g ?? 0, groups.length - 1)
    const group = groups[gi]
    // an optional field with a bad value never blocks Continue: it is saved empty and named in a note
    const { blocking, cleared: optionalBad } = splitOptionalErrors(
        Object.fromEntries(group.list.filter((q) => errors[q.key]).map((q) => [q.key, errors[q.key]])), clean)
    const groupErr = group.list.filter((q) => blocking[q.key])
    const tried = !!touched[`__g${gi}`]
    const shownErr = (k) => serverErr[k] || (touched[k] || tried ? errors[k] : null)
    const done = group.list.filter((q) => clean[q.key] && !errors[q.key]).length
    const focusFirst = (keys) => {
        const key = group.list.map((q) => q.key).find((k) => keys.includes(k))
        const el = key && document.getElementById(`ans-${key}`)
        if (el) { el.scrollIntoView({ block: 'center' }); el.focus?.() }
    }

    function next() {
        setNote(null)
        setClearedNote(null)
        setTouched((t) => ({ ...t, [`__g${gi}`]: true }))
        if (groupErr.length) { focusFirst(groupErr.map((q) => q.key)); return }
        const out = {}
        for (const q of group.list) if (clean[q.key]) out[q.key] = clean[q.key]
        for (const c of optionalBad) out[c.key] = null          // stored empty instead of the value we could not use
        const advance = (gone) => {
            if (gone.length) {
                setValues((s) => ({ ...s, ...Object.fromEntries(gone.map((c) => [c.key, ''])) }))
                setClearedNote(`Left empty: ${gone.map((c) => `${c.label} (${c.message.replace(/\.$/, '')})`).join('; ')}. You can add it later.`)
            }
            if (gi < groups.length - 1) { setG(gi + 1); window.scrollTo?.(0, 0) } else onNext()
        }
        if (!Object.keys(out).length) { advance(optionalBad); return }
        save.mutate(out, {
            onSuccess: (d) => {
                const fromServer = Object.entries((d && d.cleared) || {})
                    .filter(([k]) => !optionalBad.some((c) => c.key === k))
                    .map(([key, message]) => ({ key, label: SCHEMA_BY_KEY.get(key)?.label || key, message: String(message).replace(/^[^:]*:\s*/, '') }))
                advance([...optionalBad, ...fromServer])
            },
            onError: (error) => {
                const fields = serverFields(error) || {}
                setServerErr(fields)
                setNote(error)
                focusFirst(Object.keys(fields))
            },
        })
    }

    return (
        <Stepper step={stepNo('answers')} total={TOTAL} title="Your answers"
            hint={`${group.name} · part ${gi + 1} of ${groups.length} · ${done} of ${group.list.length} answered`}
            onBack={gi > 0 ? () => setG(gi - 1) : onBack} onNext={next} busy={save.isPending}
            error={noteText(note) || (tried && groupErr.length ? `${groupErr.length} to fix: ${groupErr[0].label}` : null)}>
            {clearedNote && <p className="field-hint" role="status" style={{ marginBottom: 12 }}>{clearedNote}</p>}
            <div className="aa-form-grid">
                {group.list.map((q) => (
                    <AnswerInput key={q.key} q={q} value={values[q.key]} values={values} error={shownErr(q.key)} warning={warnings[q.key]}
                        onChange={(v) => { setValues((s) => ({ ...s, [q.key]: v })); if (serverErr[q.key]) setServerErr((s) => ({ ...s, [q.key]: null })) }}
                        onBlur={() => setTouched((t) => ({ ...t, [q.key]: true }))} />
                ))}
            </div>
        </Stepper>
    )
}

// ── Step 5: review, email alerts, consent ───────────────────────────
function ReviewStep({ me, done, onBack, go }) {
    const save = useSaveProfile(INLINE)
    const navigate = useNavigate()
    const email = me?.email || {}
    const prefs = me?.alert_prefs || { email: true, push: true }
    const p = prefsJson(me)
    const [contact, setContact] = useState(email.contact_email || '')
    const [alertEmail, setAlertEmail] = useState(prefs.email !== false)
    const [consent, setConsent] = useState(false)
    const [tried, setTried] = useState(false)
    const [note, setNote] = useState(null)
    const address = email.address || (email.alias ? `${email.alias}@apply.vloombox.in` : '')
    const value = contact.trim()
    const emailErr = !value ? 'Enter the email we should alert.' : value.length > 254 || !EMAIL_RE.test(value) ? 'Enter a valid email, e.g. you@gmail.com.' : null
    const openStep = SETUP_ORDER.slice(0, -1).find((id) => !done[id])

    function finish() {
        setNote(null)
        setTried(true)
        // every earlier step must be done first: the error names it, and the row above opens it
        if (openStep || emailErr || !consent) return
        save.mutate({ email_mode: 'inbox', contact_email: value, alert_prefs: { email: alertEmail }, consent: true, onboarding_done: true }, {
            onSuccess: () => { toast.success('Setup complete.'); writeSetupStep(null); navigate('/autoapply/buy') },
            onError: (error) => setNote(error),
        })
    }

    const list = (a) => (Array.isArray(a) && a.length ? a.join(', ') : 'Not set')
    const status = (id) => ({ meta: done[id] ? 'Done' : 'To do', metaTone: done[id] ? 'success' : 'attention', onClick: () => go(id) })
    const err = noteText(note)
        || (openStep ? `Finish ${SETUP_LABELS[openStep]} first. Tap it above.` : null)
        || (tried ? emailErr || (!consent ? 'Tick the consent box to finish.' : null) : null)
    return (
        <Stepper step={stepNo('review')} total={TOTAL} title="Finish" hint="Tap a line to change it."
            onBack={onBack} onNext={finish} canNext={!openStep} busy={save.isPending} nextLabel="Finish setup" error={err}>
            <div className="aa-stack" style={{ gap: 18 }}>
                <ul className="sys-rows">
                    <li><Row title={SETUP_LABELS.role} sub={`${list(p.titles)} · ${MATCH_LEVELS.find((l) => l.value === matchLevelOf(p)).label} match`} {...status('role')} /></li>
                    <li><Row title={SETUP_LABELS.location} sub={list(p.locations)} {...status('location')} /></li>
                    <li><Row title={SETUP_LABELS.resume} sub={resumePath(me) ? 'On file' : 'Not added'} {...status('resume')} /></li>
                    <li><Row title={SETUP_LABELS.answers} {...status('answers')} /></li>
                </ul>

                <div className={`aa-field${tried && emailErr ? ' is-invalid' : ''}`}>
                    <label className="field-label" htmlFor="em-contact">Send alerts to<span className="aa-req" aria-hidden> *</span></label>
                    <input id="em-contact" type="email" className="input-field" value={contact} maxLength={254} onChange={(e) => setContact(e.target.value)}
                        placeholder="you@example.com" autoComplete="email" aria-required="true" aria-invalid={!!(tried && emailErr)} aria-describedby="em-contact-hint" />
                    <div id="em-contact-hint" className="field-hint">We email you when interviews or tests arrive.</div>
                </div>
                <div className="aa-field">
                    <span className="field-label" id="em-alert-lab">Daily email alert</span>
                    <div className="aa-segmented" role="radiogroup" aria-labelledby="em-alert-lab">
                        <button type="button" role="radio" aria-checked={alertEmail} onClick={() => setAlertEmail(true)}>On</button>
                        <button type="button" role="radio" aria-checked={!alertEmail} onClick={() => setAlertEmail(false)}>Off</button>
                    </div>
                </div>
                <details className="aa-more">
                    <summary>Your apply address and phone alerts</summary>
                    <div className="aa-stack" style={{ marginTop: 10 }}>
                        <p className="aa-muted" style={{ margin: 0 }}>Companies write to this address. Mail shows in your Inbox.</p>
                        {address ? (
                            <div className="aa-row">
                                <code className="aa-code" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{address}</code>
                                <CopyButton text={address} label="Copy" />
                            </div>
                        ) : <p className="aa-faint" style={{ margin: 0 }}>Made when you finish setup.</p>}
                        <NotifyButton />
                    </div>
                </details>

                <label className="aa-check">
                    <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required aria-required="true" />
                    <span>
                        I agree that Vloombox submits job applications on my behalf using my profile, resume and answers, and creates
                        accounts on company career sites where needed. I can pause anytime.<span className="aa-req" aria-hidden> *</span>
                    </span>
                </label>
                {me?.consent_at || me?.profile?.consent_at ? <p className="aa-faint" style={{ margin: 0 }}>You gave consent before. Ticking again confirms it.</p> : null}
            </div>
        </Stepper>
    )
}

export default function SetupSection({ initialStep = null }) {
    const me = useAutoApplyMe()
    const answersQ = useAnswers()
    const [params, setParams] = useSearchParams()
    const rawWanted = params.get('step') || initialStep
    const wanted = STEP_ALIAS[rawWanted] || rawWanted
    const [draft, setDraft] = useState(null)

    useEffect(() => {
        if (me.data && draft === null) {
            const p = profileJson(me.data)
            setDraft(Object.keys(p).length ? p : {})
        }
    }, [me.data, draft])

    // Which steps are complete (server state), so later steps stay locked until the previous one is done.
    const m = me.data || {}
    const prof = profileJson(m)
    const pf = m.prefs || {}
    const missing = (m.readiness?.missing || m.profile_check?.missing || []).map((x) => (x && typeof x === 'object' ? x.key : String(x || '')))
    const NON_ANSWER = new Set(['onboarding', 'resume', 'email', 'prefs', 'titles', 'consent', 'experience_years', 'facts.total_experience_years'])
    const resumeDone = !!(m.resume_path || prof.resume_path) && !missing.includes('resume')
    // every setup question, not only the gate's: a required answer left blank (or no longer valid) keeps the step open
    const saved = answersQ.data?.answers || {}
    const ansErrors = answersQ.data ? validateSetupAnswers(saved).errors : null
    const roleErr = ansErrors && Object.keys(ansErrors).some((k) => SCHEMA_BY_KEY.get(k)?.step === 'role')
    const answerErr = !ansErrors || Object.keys(ansErrors).some((k) => SCHEMA_BY_KEY.get(k)?.step !== 'role')
    const done = {
        role: Array.isArray(pf.titles) && pf.titles.length > 0 && !!ansErrors && !roleErr,
        location: Array.isArray(pf.locations) && pf.locations.length > 0,
        resume: resumeDone,
        answers: resumeDone && !missing.some((k) => !NON_ANSWER.has(k)) && !answerErr,
        review: !!(m.consent_at && m.onboarding_done) && !missing.includes('email'),
    }
    const allDone = SETUP_ORDER.every((id) => done[id])
    const [reached, setReached] = useState(0) // steps opened with Continue in this visit stay open
    const unlocked = (i) => i === 0 || i <= reached || SETUP_ORDER.slice(0, i).every((id) => done[id])
    const firstOpen = Math.max(0, SETUP_ORDER.findIndex((id) => !done[id]))
    const stepId = SETUP_ORDER.includes(wanted) ? wanted : SETUP_ORDER[allDone ? SETUP_ORDER.length - 1 : firstOpen]
    const idx = SETUP_ORDER.indexOf(stepId)

    const setStep = (id, replace = false) => { setParams({ step: id }, { replace }); window.scrollTo?.(0, 0) }
    const go = (id) => { const i = SETUP_ORDER.indexOf(id); if (i >= 0 && unlocked(i)) setStep(id) }
    const next = () => {
        if (idx < SETUP_ORDER.length - 1) {
            setReached((r) => Math.max(r, idx + 1))
            setStep(SETUP_ORDER[idx + 1])
        }
    }
    const back = idx > 0 ? () => setStep(SETUP_ORDER[idx - 1]) : undefined

    // pin the open step in the URL: a step derived from "first unfinished" would jump ahead (and unmount the
    // step mid-save) as soon as a Continue saves it, e.g. Role also stores the default location, skipping Location
    useEffect(() => {
        if (me.data && answersQ.data && !SETUP_ORDER.includes(wanted)) setStep(stepId, true)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [me.data, answersQ.data, wanted])

    // a deep link to a locked step falls back to the first unfinished one
    useEffect(() => {
        if (me.data && answersQ.data && !unlocked(idx)) setStep(SETUP_ORDER[firstOpen], true)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [me.data, answersQ.data, idx])

    // funnel event + remembered step (this device only, the step id, never answers) whenever a step opens
    const loaded = !!me.data
    useEffect(() => {
        if (!loaded) return
        track(TRACK.SETUP_STEP, { step: idx + 1, of: TOTAL, label: stepId })
        if (!m.onboarding_done) writeSetupStep(stepId)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [stepId, loaded])

    if (me.isLoading || answersQ.isLoading) return <LoadingState label="Loading…" />
    if (me.isError) return <ErrorState err={me.error} onRetry={() => me.refetch()} title="Could not load your setup" />
    if (!me.data) return null
    return (
        <div className="aa-setup">
            {stepId === 'role' && <RoleStep key="role" me={me.data} onNext={next} draft={draft} />}
            {stepId === 'location' && <LocationStep key="location" me={me.data} onNext={next} onBack={back} />}
            {stepId === 'resume' && <ResumeStep me={me.data} onNext={next} onBack={back} draft={draft || {}} setDraft={setDraft} />}
            {stepId === 'answers' && <AnswersStep me={me.data} onNext={next} onBack={back} draft={draft} />}
            {stepId === 'review' && <ReviewStep me={me.data} done={done} onBack={back} go={go} />}
        </div>
    )
}
