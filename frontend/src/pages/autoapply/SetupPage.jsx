import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCircle2, Plus } from 'lucide-react'
import { ErrorState, LoadingState, errorText } from '../../components/shared/states'
import { Stepper } from '../../components/ui'
import { track, TRACK } from '../../lib/track'
import {
    searchCities, searchColleges, useAnswers, useAutoApplyMe, useSaveAnswers, useSaveProfile, useUploadResume,
} from '../../lib/useAutoApply'
import { CopyButton, SETUP_LABELS, SETUP_ORDER, writeSetupStep } from './ui'
import NotifyButton from './NotifyButton'
import { toast } from '../../lib/toast'
import {
    APPLY_COUNTRY_OPTIONS, BRANCHES, DEGREES, DEGREE_NAMES, EMAIL_RE, GRAD_YEARS, LOCATION_OPTIONS, MATCH_LEVELS, anywhereFor, locationUiOptions,
    MAX_LOCATIONS, MAX_SKILLS, MAX_TITLES, PAGE_GROUPS, PHONE_CODES, PROFILE_KEYS, SCHEMA_BY_KEY, SKILLS, TITLE_OPTIONS,
    checkAnswer, closestOption, fmtNum, isRequired, isShown, maskPhoneDigits, matchLevelOf, optionsOf, pageOfQuestion, parseNumber,
    softWarnings, splitOptionalErrors, splitPhone, validateProfileDraft, validateSetupAnswers,
} from '../../../lib/autoapply/setupOptions.js'
import { applyCountryOf, countryNameFor, workAuthDefault } from '../../../lib/autoapply/applyCountry.js'
import { CompanyCombo, CtcInput, DateInput, DaysChips, Dropdown, FieldError, MonthYearInput, NumberUnitInput, SkillChips, TitleCombo, validateOrgName } from './inputs'

// Setup = 5 pages: Role & location -> Resume -> About you -> Work & education -> Screening & finish.
// Each page is one screen ("Step N of 5" is always true). Every Continue saves to the server (PUT /profile,
// /answers), so progress survives leaving; the step id is also remembered on this device (ui.jsx readSetupStep).

const INLINE = { meta: { inlineError: true } }
const TOTAL = SETUP_ORDER.length
// old step ids (deep links, guide CTAs, server "fix" links) -> new ones
const STEP_ALIAS = { prefs: 'role', location: 'role', answers: 'about', review: 'finish', email: 'finish', consent: 'finish' }
const stepNo = (id) => SETUP_ORDER.indexOf(id) + 1
const PAGE_TITLES = {
    about: { title: 'About you', hint: 'How companies reach you.' },
    work: { title: 'Work and education', hint: 'Your job, pay, notice and degree.' },
    finish: { title: 'Screening and finish', hint: 'Common form questions, then alerts and consent.' },
}

const MAX_RESUME_BYTES = 5 * 1024 * 1024
const TEXT_MAX = 200

function profileJson(me) {
    const p = me?.profile
    if (p && typeof p === 'object' && p.profile && typeof p.profile === 'object') return p.profile
    return p && typeof p === 'object' ? p : {}
}
const prefsJson = (me) => me?.prefs || me?.profile?.prefs || {}
const resumePath = (me) => me?.profile?.resume_path || me?.resume_path || null
const serverFields = (err) => (err?.body?.error?.fields && typeof err.body.error.fields === 'object' ? err.body.error.fields : null)
const noteText = (e) => (e ? (e.code === 'consent_required' ? `${errorText(e)} Tick the consent box below.` : errorText(e)) : null)
const labelize = (k) => k.replace(/[_.]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const shiftDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d) }
const shiftYears = (n) => { const d = new Date(); d.setFullYear(d.getFullYear() + n); return ymd(d) }
const DEGREE_OPTIONS = [...new Set([...DEGREE_NAMES, ...DEGREES])]
const yearOptions = () => GRAD_YEARS().map((o) => o.value)

// ── education helpers: the degree you HAVE (highest completed) fills the form answers ──
const LEVEL = (d) => {
    const t = String(d || '')
    if (/ph\.?\s?d|doctor/i.test(t)) return 6
    if (/^(m|integrated m|dual)|master|pg|mba|mca|llm/i.test(t)) return 5
    if (/^(b|bachelor)|mbbs|llb|^ba\b/i.test(t)) return 4
    if (/diploma|iti/i.test(t)) return 3
    if (/12/.test(t)) return 2
    return 1
}
const HIGHEST_BY_LEVEL = { 6: 'phd', 5: 'master', 4: 'bachelor', 3: 'diploma', 2: 'high_school', 1: 'high_school' }
function completedDegree(eds) {
    const list = (Array.isArray(eds) ? eds : []).filter((e) => e && typeof e === 'object' && e.degree)
    const done = list.filter((e) => !e.pursuing).sort((a, b) => LEVEL(b.degree) - LEVEL(a.degree))
    return done[0] || list[0] || null
}

/** A parsed / default value -> the stored form of that question ('' when it does not fit). Dropdowns take the closest option. */
const firstOption = (q, raw) => {
    if (raw === null || raw === undefined || raw === '') return ''
    const r = checkAnswer(q, raw)
    if (r.ok) return r.value
    if (q.type === 'select') return closestOption(optionsOf(q), raw)?.value || ''
    return ''
}

/** Pre-fill empty answers from the resume draft, the question defaults and legacy prefs. */
function seedAnswers(saved, draft, questions, prefs = {}, geo = {}) {
    const base = { ...(saved || {}) }
    for (const [key, raw] of Object.entries(base)) {
        const q = SCHEMA_BY_KEY.get(key)
        if (!q || raw === null || raw === undefined || raw === '') continue
        if (q.type === 'number') { const r = checkAnswer(q, raw); if (r.ok) base[key] = r.value; continue }
        if (q.type !== 'select' || q.allowOther) continue
        if (!checkAnswer(q, raw).ok) base[key] = firstOption(q, raw)
    }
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
    const jobs = (Array.isArray(d.experience) ? d.experience : []).filter((e) => e && typeof e === 'object')
    const job = jobs.find((e) => e.current || !e.end) || jobs[0] || {}
    if (jobs.some((e) => e.current)) setIf('facts.currently_employed', 'yes')
    setIf('fields.current_company', d.current_company || job.company)
    setIf('fields.current_title', d.current_title || job.title)
    const ed = completedDegree(d.education) || {}
    setIf('fields.school', ed.school || sg['fields.school'])
    setIf('fields.degree', ed.degree || sg['fields.degree'])
    setIf('facts.education_branch', ed.field || sg['facts.education_branch'])
    setIf('facts.graduation_year', ed.end_year || sg['facts.graduation_year'])
    if (ed.degree) setIf('facts.highest_degree', HIGHEST_BY_LEVEL[LEVEL(ed.degree)])
    const yrs = Number(d.total_experience_years ?? sg['facts.total_experience_years'])
    if (Number.isFinite(yrs) && yrs >= 0) {
        const y = fmtNum(Math.min(50, yrs), 1)
        setIf('facts.total_experience_years', y)
        setIf('facts.relevant_experience_years', y)
    }
    if (Array.isArray(d.languages) && d.languages.length && !base['facts.languages']) setIf('facts.languages', d.languages.join(', '))
    // Country and work authorisation default to the user's own country (apply country / profile), not always India
    if (geo.applyCountry) {
        setIf('fields.country', countryNameFor(geo.applyCountry, geo.profileCountry))
        setIf('facts.work_authorized_in', workAuthDefault(geo.applyCountry, geo.profileCountry))
    }
    for (const q of questions) {
        if (geo.applyCountry && geo.applyCountry !== 'IN' && (q.key === 'fields.country' || q.key === 'facts.work_authorized_in')) continue
        if (!base[q.key] && q.default != null) base[q.key] = firstOption(SCHEMA_BY_KEY.get(q.key) || q, q.default)
    }
    return base
}

// ── small inputs ───────────────────────────────────────────────────
function YesNo({ id, value, onChange, options, invalid, describedBy }) {
    return (
        <div className="aa-segmented" role="radiogroup" aria-labelledby={`${id}-lab`} aria-invalid={invalid} aria-describedby={describedBy} id={id}>
            {options.map((o) => (
                <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>
            ))}
        </div>
    )
}

/** Mobile number: country-code dropdown + digits only. Value: '+<code> <digits>' ('' while no digits). */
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

const WIDE = new Set(['facts.languages', 'facts.work_authorized_in', 'fields.address_line1', 'facts.disciplinary_action'])

function AnswerInput({ q, value, values, onChange, onBlur, error, warning }) {
    const id = `ans-${q.key}`
    const req = isRequired(q, values || {})
    const describedBy = [q.help && `${id}-help`, error && `${id}-err`, !error && warning && `${id}-warn`].filter(Boolean).join(' ') || undefined
    const options = Array.isArray(q.options) ? q.options : optionsOf(q)
    const common = { id, invalid: !!error, describedBy, required: req }
    const isChips = q.type === 'number' && q.unit === 'days'
    const cityState = values && values['fields.state']
    const loadCities = useCallback((t) => searchCities(t, cityState), [cityState])
    let input
    if (q.type === 'number' && q.unit === 'years') {
        input = <NumberUnitInput {...common} value={value ?? ''} onChange={onChange} onBlur={onBlur} min={q.min} max={q.max} step={q.step || 0.5} />
    } else if (q.type === 'number' && q.unit === 'lpa') {
        input = <CtcInput {...common} value={value ?? ''} onChange={onChange} onBlur={onBlur} />
    } else if (isChips) {
        input = <DaysChips {...common} value={value ?? ''} onChange={onChange} onBlur={onBlur} chips={q.chips} max={q.max}
            zeroLabel={q.key === 'facts.earliest_start_days' ? 'Immediately' : 'Immediate'} />
    } else if (q.type === 'number') {
        input = <input {...common} className="input-field" type="text" inputMode="decimal" value={value ?? ''} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} aria-invalid={!!error} aria-describedby={describedBy} />
    } else if (q.type === 'yesno') {
        input = <YesNo id={id} value={value} onChange={(v) => { onChange(v); onBlur() }} options={options} invalid={!!error} describedBy={describedBy} />
    } else if (q.type === 'multiselect') {
        const joiner = q.joiner || ', '
        const arr = String(value || '').split(',').map((s) => s.trim()).filter(Boolean)
        input = <Dropdown {...common} multiple max={q.maxItems} options={options} value={arr} onChange={(a) => onChange(a.join(joiner))} onBlur={onBlur}
            placeholder={`Choose ${q.label.toLowerCase()}`} />
    } else if (q.key === 'fields.city') {
        input = <Dropdown {...common} loadOptions={loadCities} value={value ?? ''} onChange={onChange} onBlur={onBlur} allowOther
            placeholder="Choose…" searchPlaceholder={cityState && cityState !== 'Outside India' ? `Cities in ${cityState}` : 'Type your city'}
            emptyHint="Type a few letters of your city." check={(t) => (checkAnswer(q, t).ok ? null : checkAnswer(q, t).message)} />
    } else if (q.type === 'select') {
        input = <Dropdown {...common} options={options} value={value ?? ''} onChange={onChange} onBlur={onBlur} allowOther={!!q.allowOther}
            placeholder="Choose…" check={(t) => (checkAnswer(q, t).ok ? null : checkAnswer(q, t).message)} />
    } else if (q.type === 'date') {
        const range = q.lwd ? { min: shiftDays(-183), max: shiftDays(366) } : q.minAge != null ? { min: shiftYears(-(q.maxAge || 80)), max: shiftYears(-q.minAge) } : {}
        input = <DateInput {...common} value={value} onChange={(v) => { onChange(v); if (v) onBlur() }} onBlur={onBlur} {...range} />
    } else if (q.suggest === 'titles') {
        input = <TitleCombo id={id} value={value ?? ''} onChange={onChange} onBlur={onBlur} invalid={!!error} describedBy={describedBy} />
    } else if (q.suggest === 'degrees') {
        input = <Dropdown {...common} options={DEGREE_OPTIONS} value={value ?? ''} onChange={onChange} onBlur={onBlur} allowOther placeholder="Choose your degree"
            check={(t) => validateOrgName(t, { min: 2, max: 80, label: 'degree' })} />
    } else if (q.suggest === 'schools') {
        input = <Dropdown {...common} loadOptions={searchColleges} value={value ?? ''} onChange={onChange} onBlur={onBlur} allowOther
            placeholder="Choose your college" searchPlaceholder="Type college name, e.g. NIT Silchar" emptyHint="Type a few letters of your college."
            check={(t) => validateOrgName(t, { min: 2, max: 120, label: 'college' })} />
    } else if (q.suggest === 'companies') {
        input = <CompanyCombo id={id} value={value ?? ''} onChange={onChange} onBlur={onBlur} maxLength={q.max || 80} invalid={!!error} describedBy={describedBy} />
    } else if (q.widget === 'phone') {
        input = <PhoneInput {...common} value={value ?? ''} onChange={onChange} onBlur={onBlur} />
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
    const labelled = !(q.type === 'yesno' || isChips)
    return (
        <div className={`aa-field${error ? ' is-invalid' : ''}${WIDE.has(q.key) ? ' is-wide' : ''}`}>
            <span className="field-label" id={`${id}-lab`}>
                {labelled ? <label htmlFor={id}>{q.label}</label> : q.label}
                {req && <span className="aa-req" aria-hidden> *</span>}
            </span>
            {input}
            {q.help && <div id={`${id}-help`} className="field-hint">{q.help}</div>}
            <FieldError id={`${id}-err`} msg={error} />
            {!error && warning && <div id={`${id}-warn`} className="aa-warn" role="status">{warning}</div>}
        </div>
    )
}

// ── Step 1: role and location ─────────────────────────────────────
const LEVEL_INDEX = Object.fromEntries(MATCH_LEVELS.map((l, i) => [l.value, i]))
function MatchSlider({ value, onChange }) {
    const i = LEVEL_INDEX[value] ?? 0
    const level = MATCH_LEVELS[i]
    return (
        <div className="aa-field is-wide">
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

// saved prefs may hold values from older inputs: keep only list values (canonical casing)
const keepListed = (list, options) => (Array.isArray(list) ? list : [])
    .map((v) => options.find((o) => o.value.toLowerCase() === String(v).toLowerCase() || o.label.toLowerCase() === String(v).toLowerCase())?.value)
    .filter((v, i, a) => v && a.indexOf(v) === i)

const YOE_KEY = 'facts.total_experience_years'
const LOC_COPY = {
    IN: { placeholder: 'Choose states', search: 'Search a state', hint: 'States in India. "Anywhere in India" matches every state.' },
    US: { placeholder: 'Choose cities or states', search: 'Search a city or state', hint: 'Cities and states in the US. "Anywhere in US" matches every US job.' },
    EU: { placeholder: 'Choose countries or cities', search: 'Search a country or city', hint: 'Countries and cities in Europe. "Anywhere in Europe" matches every European job.' },
}
// location values that belong to a different country's picker than `country` (dropped when the saved prefs mix them)
const LOCATION_UI_VALUES_OTHER = (country) => new Set(['IN', 'US', 'EU'].filter((c) => c !== country)
    .flatMap((c) => locationUiOptions(c).map((o) => o.value)).filter((v) => v !== 'Remote' && !locationUiOptions(country).some((o) => o.value === v)))

function RoleStep({ me, onNext, draft }) {
    const save = useSaveProfile(INLINE)
    const answersQ = useAnswers()
    const saveAns = useSaveAnswers(INLINE)
    const p0 = prefsJson(me)
    const [titles, setTitles] = useState(() => keepListed(p0.titles, TITLE_OPTIONS).slice(0, MAX_TITLES))
    // the country Auto Apply applies in (US / IN / EU): only its jobs are matched, and the location list follows it
    const [country, setCountry] = useState(() => me?.apply_country || applyCountryOf(p0, {}, me?.profile_country))
    const locOptions = locationUiOptions(country)
    const [locs, setLocs] = useState(() => {
        const l = keepListed(p0.locations, LOCATION_OPTIONS).filter((v) => locOptions.some((o) => o.value === v) || !LOCATION_UI_VALUES_OTHER(country).has(v))
        return l.length ? l : [anywhereFor(country)]
    })
    const changeCountry = (c) => {
        if (!c || c === country) return
        setCountry(c)
        setLocs([anywhereFor(c)])          // locations of another country would never match
    }
    const [level, setLevel] = useState(() => matchLevelOf(p0))
    const [yoe, setYoe] = useState(null)
    const [tried, setTried] = useState(false)
    const [note, setNote] = useState(null)
    const yq = SCHEMA_BY_KEY.get(YOE_KEY)
    const saved = answersQ.data?.answers?.[YOE_KEY] ?? ''
    const parsed = draft && draft.total_experience_years !== undefined && draft.total_experience_years !== null && Number.isFinite(Number(draft.total_experience_years))
        ? fmtNum(Math.min(50, Number(draft.total_experience_years)), 1) : ''
    const savedShown = saved ? (checkAnswer(yq, saved).ok ? checkAnswer(yq, saved).value : saved) : ''
    const yoeVal = yoe ?? (savedShown || firstOption(yq, parsed))
    const yoeCheck = checkAnswer(yq, yoeVal)
    const errs = {
        titles: titles.length ? null : 'Pick at least one job title.',
        locations: locs.length ? null : 'Pick at least one location.',
        yoe: !String(yoeVal).trim() ? 'Enter your total experience in years (0 if you are a fresher).' : !yoeCheck.ok ? yoeCheck.message : null,
    }
    const shown = (k) => (tried ? errs[k] : null)
    const firstErr = tried ? Object.values(errs).find(Boolean) : null

    async function next() {
        setTried(true)
        setNote(null)
        if (Object.values(errs).some(Boolean)) return
        try {
            // both saves at once: Continue waits for the slower one, not the sum
            await Promise.all([
                save.mutateAsync({ prefs: { titles, locations: locs, match_level: level, apply_country: country } }),
                String(yoeCheck.value) === String(saved) ? null : saveAns.mutateAsync({ [YOE_KEY]: yoeCheck.value }),
            ])
            onNext()
        } catch (e) { setNote(serverFields(e)?.[YOE_KEY] || errorText(e)) }
    }
    return (
        <Stepper step={stepNo('role')} total={TOTAL} title="Role and location" hint="The jobs you want, your experience and where you want to work."
            onNext={next} busy={save.isPending || saveAns.isPending} error={note || firstErr}>
            <div className="aa-form2">
                <div className={`aa-field is-wide${shown('titles') ? ' is-invalid' : ''}`}>
                    <label className="field-label" htmlFor="pf-titles">Job titles<span className="aa-req" aria-hidden> *</span></label>
                    <Dropdown id="pf-titles" multiple max={MAX_TITLES} options={TITLE_OPTIONS} value={titles} onChange={setTitles}
                        placeholder="Choose job titles" searchPlaceholder="Search roles, e.g. backend, analyst, product" invalid={!!shown('titles')} describedBy="pf-titles-hint" />
                    <div id="pf-titles-hint" className="field-hint">Up to {MAX_TITLES}. Variants (SDE, Developer) are included.</div>
                </div>
                <div className={`aa-field${shown('yoe') ? ' is-invalid' : ''}`}>
                    <label className="field-label" htmlFor="pf-yoe">Total experience<span className="aa-req" aria-hidden> *</span></label>
                    <NumberUnitInput id="pf-yoe" value={yoeVal} onChange={setYoe} required invalid={!!shown('yoe')} min={yq.min} max={yq.max} step={yq.step || 0.5}
                        describedBy={['pf-yoe-hint', shown('yoe') && 'pf-yoe-err'].filter(Boolean).join(' ')} />
                    <div id="pf-yoe-hint" className="field-hint">{parsed && !saved && yoe === null ? 'From your resume. Check it.' : 'In years, e.g. 4.5. 0 if you are a fresher.'}</div>
                    <FieldError id="pf-yoe-err" msg={shown('yoe')} />
                </div>
                <div className="aa-field">
                    <label className="field-label" htmlFor="pf-country">Country you apply in<span className="aa-req" aria-hidden> *</span></label>
                    <Dropdown id="pf-country" options={APPLY_COUNTRY_OPTIONS} value={country} onChange={changeCountry} placeholder="Choose a country" describedBy="pf-country-hint" />
                    <div id="pf-country-hint" className="field-hint">Auto Apply only applies to jobs in this country.</div>
                </div>
                <div className={`aa-field${shown('locations') ? ' is-invalid' : ''}`}>
                    <label className="field-label" htmlFor="pf-locs">Where you want to work<span className="aa-req" aria-hidden> *</span></label>
                    <Dropdown key={country} id="pf-locs" multiple max={MAX_LOCATIONS} options={locOptions} value={locs} onChange={setLocs}
                        placeholder={LOC_COPY[country].placeholder} searchPlaceholder={LOC_COPY[country].search} invalid={!!shown('locations')} describedBy="pf-locs-hint" />
                    <div id="pf-locs-hint" className="field-hint">{LOC_COPY[country].hint}</div>
                </div>
                <MatchSlider value={level} onChange={setLevel} />
            </div>
        </Stepper>
    )
}

// ── Step 2: resume (structured, editable) ───────────────────────────
const blankJob = () => ({ company: '', title: '', location: '', start: '', end: '', current: false, description: '' })
const blankEdu = () => ({ degree: '', field: '', school: '', start_year: '', end_year: '', score: '', pursuing: false })
const entryList = (v) => (Array.isArray(v) ? v.filter((e) => e && typeof e === 'object' && !Array.isArray(e)) : [])

function Fld({ id, label, req, err, hint, wide, children }) {
    return (
        <div className={`aa-field${err ? ' is-invalid' : ''}${wide ? ' is-wide' : ''}`}>
            <label className="field-label" htmlFor={id}>{label}{req && <span className="aa-req" aria-hidden> *</span>}</label>
            {children}
            {hint && <div className="field-hint">{hint}</div>}
            <FieldError id={`${id}-err`} msg={err} />
        </div>
    )
}

function ExperienceEditor({ list, onChange, errors, tried }) {
    const set = (i, patch) => onChange(list.map((e, k) => (k === i ? { ...e, ...patch } : e)))
    const err = (i, f) => (tried ? errors[`experience.${i}.${f}`] : null)
    return (
        <div className="aa-stack" style={{ gap: 12 }}>
            {list.map((e, i) => (
                <div className="aa-entry" key={i}>
                    <div className="aa-entry-head">
                        <strong>{e.title || e.company ? `${e.title || 'Role'}${e.company ? ` · ${e.company}` : ''}` : `Job ${i + 1}`}</strong>
                        <button type="button" className="aa-link-btn" onClick={() => onChange(list.filter((_, k) => k !== i))}>Remove</button>
                    </div>
                    <div className="aa-form2">
                        <Fld id={`ex-${i}-company`} label="Company" req err={err(i, 'company')}>
                            <CompanyCombo id={`ex-${i}-company`} value={e.company || ''} onChange={(v) => set(i, { company: v })} maxLength={120} invalid={!!err(i, 'company')} />
                        </Fld>
                        <Fld id={`ex-${i}-title`} label="Job title" req err={err(i, 'title')}>
                            <TitleCombo id={`ex-${i}-title`} value={e.title || ''} onChange={(v) => set(i, { title: v })} invalid={!!err(i, 'title')} />
                        </Fld>
                        <Fld id={`ex-${i}-from`} label="From" err={err(i, 'start')}>
                            <MonthYearInput id={`ex-${i}-from`} label="From" value={e.start || ''} onChange={(v) => set(i, { start: v })} minYear={1950} invalid={!!err(i, 'start')} />
                        </Fld>
                        <Fld id={`ex-${i}-to`} label="To" err={err(i, 'end')}>
                            {e.current
                                ? <div className="input-field aa-dd-btn" aria-disabled="true"><span className="aa-dd-val">Present</span></div>
                                : <MonthYearInput id={`ex-${i}-to`} label="To" value={e.end && e.end !== 'Present' ? e.end : ''} onChange={(v) => set(i, { end: v })} minYear={1950} invalid={!!err(i, 'end')} />}
                            <label className="aa-check" style={{ marginTop: 6 }}>
                                <input type="checkbox" checked={!!e.current} onChange={(ev) => set(i, { current: ev.target.checked, end: ev.target.checked ? '' : e.end === 'Present' ? '' : e.end })} />
                                <span>I currently work here</span>
                            </label>
                        </Fld>
                        <Fld id={`ex-${i}-loc`} label="Location" wide>
                            <input id={`ex-${i}-loc`} className="input-field" value={e.location || ''} maxLength={120} placeholder="City, e.g. Pune" onChange={(ev) => set(i, { location: ev.target.value })} />
                        </Fld>
                        <Fld id={`ex-${i}-desc`} label="What you did" wide err={err(i, 'description')} hint="One point per line.">
                            <textarea id={`ex-${i}-desc`} className="input-field" rows={4} maxLength={2000} value={e.description || ''} onChange={(ev) => set(i, { description: ev.target.value })} />
                        </Fld>
                    </div>
                </div>
            ))}
            <button type="button" className="aa-btn" onClick={() => onChange([...list, blankJob()])} disabled={list.length >= 30}><Plus size={16} aria-hidden="true" /> Add a job</button>
        </div>
    )
}

function EducationEditor({ list, onChange, errors, tried }) {
    const set = (i, patch) => onChange(list.map((e, k) => (k === i ? { ...e, ...patch } : e)))
    const err = (i, f) => (tried ? errors[`education.${i}.${f}`] : null)
    const years = yearOptions()
    return (
        <div className="aa-stack" style={{ gap: 12 }}>
            {list.map((e, i) => (
                <div className="aa-entry" key={i}>
                    <div className="aa-entry-head">
                        <strong>{e.degree ? `${e.degree}${e.field ? `, ${e.field}` : ''}` : `Degree ${i + 1}`}{e.pursuing ? ' (pursuing)' : ''}</strong>
                        <button type="button" className="aa-link-btn" onClick={() => onChange(list.filter((_, k) => k !== i))}>Remove</button>
                    </div>
                    <div className="aa-form2">
                        <Fld id={`ed-${i}-deg`} label="Degree" req err={err(i, 'degree')}>
                            <Dropdown id={`ed-${i}-deg`} options={DEGREE_OPTIONS} value={e.degree || ''} onChange={(v) => set(i, { degree: v })} allowOther placeholder="Choose degree"
                                check={(t) => validateOrgName(t, { min: 2, max: 80, label: 'degree' })} invalid={!!err(i, 'degree')} />
                        </Fld>
                        <Fld id={`ed-${i}-field`} label="Branch">
                            <Dropdown id={`ed-${i}-field`} options={BRANCHES} value={e.field || ''} onChange={(v) => set(i, { field: v })} allowOther placeholder="Choose branch"
                                check={(t) => validateOrgName(t, { min: 2, max: 100, label: 'branch' })} />
                        </Fld>
                        <Fld id={`ed-${i}-school`} label="College" req err={err(i, 'school')} wide>
                            <Dropdown id={`ed-${i}-school`} loadOptions={searchColleges} value={e.school || ''} onChange={(v) => set(i, { school: v })} allowOther
                                placeholder="Choose college" searchPlaceholder="Type college name, e.g. IIT Patna" emptyHint="Type a few letters of your college."
                                check={(t) => validateOrgName(t, { min: 2, max: 120, label: 'college' })} invalid={!!err(i, 'school')} />
                        </Fld>
                        <Fld id={`ed-${i}-from`} label="Start year" err={err(i, 'start_year')}>
                            <select id={`ed-${i}-from`} className="input-field provider-select" value={e.start_year || ''} onChange={(ev) => set(i, { start_year: ev.target.value })}>
                                <option value="">Year</option>
                                {years.map((y) => <option key={y} value={y}>{y}</option>)}
                            </select>
                        </Fld>
                        <Fld id={`ed-${i}-to`} label={e.pursuing ? 'Expected end year' : 'Graduation year'} req err={err(i, 'end_year')}>
                            <select id={`ed-${i}-to`} className="input-field provider-select" value={e.end_year || ''} onChange={(ev) => set(i, { end_year: ev.target.value })}>
                                <option value="">Year</option>
                                {years.map((y) => <option key={y} value={y}>{y}</option>)}
                            </select>
                            <label className="aa-check" style={{ marginTop: 6 }}>
                                <input type="checkbox" checked={!!e.pursuing} onChange={(ev) => set(i, { pursuing: ev.target.checked })} />
                                <span>Currently pursuing</span>
                            </label>
                        </Fld>
                        <Fld id={`ed-${i}-score`} label="CGPA or %">
                            <input id={`ed-${i}-score`} className="input-field" value={e.score || ''} maxLength={20} placeholder="e.g. 8.5 CGPA or 82%" onChange={(ev) => set(i, { score: ev.target.value })} />
                        </Fld>
                    </div>
                </div>
            ))}
            <button type="button" className="aa-btn" onClick={() => onChange([...list, blankEdu()])} disabled={list.length >= 10}><Plus size={16} aria-hidden="true" /> Add a degree</button>
        </div>
    )
}

/** Entry checks the page adds on top of the server rules: every degree needs a college and a year. */
function entryErrors(draft) {
    const errs = validateProfileDraft(draft, { strict: true })
    entryList(draft.education).forEach((e, i) => {
        if (!String(e.degree || '').trim()) errs[`education.${i}.degree`] = 'Choose the degree.'
        if (!String(e.school || '').trim()) errs[`education.${i}.school`] = 'Choose the college.'
        if (!String(e.end_year || '').trim()) errs[`education.${i}.end_year`] = 'Pick the year.'
    })
    entryList(draft.experience).forEach((e, i) => {
        if (!e.current && e.start && !e.end) errs[`experience.${i}.end`] = 'Pick the end month, or tick "I currently work here".'
    })
    return errs
}

function ResumeStep({ me, onNext, onBack, draft, setDraft }) {
    const upload = useUploadResume(INLINE)
    const save = useSaveProfile(INLINE)
    const saveAns = useSaveAnswers(INLINE)
    const [fileErr, setFileErr] = useState('')
    const [note, setNote] = useState(null)
    const [tried, setTried] = useState(false)
    const onFile = me ? resumePath(me) : null
    const d = draft || {}
    const exp = entryList(d.experience)
    const edu = entryList(d.education)
    const skills = (Array.isArray(d.skills) ? d.skills : []).map((x) => (typeof x === 'string' ? x : x?.name)).filter(Boolean)
    const work = { ...d, experience: exp, education: edu, skills }
    const errors = entryErrors(work)
    const nErr = Object.keys(errors).length
    const firstMsg = Object.entries(errors)[0]

    function pick(e) {
        const f = e.target.files?.[0]
        e.target.value = ''
        setFileErr('')
        setNote(null)
        if (!f) return
        if (!/\.(pdf|docx)$/i.test(f.name)) { setFileErr('Upload a PDF or DOCX file.'); return }
        if (f.size > MAX_RESUME_BYTES) { setFileErr('That file is over 5 MB.'); return }
        upload.mutate(f, {
            onSuccess: (res) => { setDraft(res?.parsed || {}); setTried(false) },
            onError: (err) => setFileErr(errorText(err)),
        })
    }

    async function next() {
        setNote(null)
        setTried(true)
        if (!onFile) { setFileErr('Upload your resume first.'); return }
        if (!edu.length) { setNote('Add at least one degree.'); return }
        if (nErr) return
        const known = Object.fromEntries(Object.entries(work).filter(([key]) => PROFILE_KEYS.has(key)))
        // the degree you have also fills the Education answers (forms ask "highest qualification", "college", "year")
        const ed = completedDegree(edu)
        const eduAns = ed && ed.degree && ed.school && ed.end_year ? {
            'facts.highest_degree': HIGHEST_BY_LEVEL[LEVEL(ed.degree)], 'fields.degree': ed.degree, 'fields.school': ed.school,
            'facts.graduation_year': String(ed.end_year), ...(ed.field ? { 'facts.education_branch': ed.field } : {}),
        } : null
        try {
            await Promise.all([
                save.mutateAsync({ profile: known }),
                eduAns ? saveAns.mutateAsync(eduAns).catch(() => null) : null,   // never blocks: Work and education asks again
            ])
            onNext()
        } catch (e) {
            const f = serverFields(e)
            setNote(f ? `${labelize(Object.keys(f)[0].replace(/^profile\./, '').replace(/\.(\d+)\./, ' $1 '))}: ${Object.values(f)[0]}` : e)
        }
    }

    const fixMsg = tried && nErr ? `${nErr} item${nErr === 1 ? '' : 's'} to fix: ${labelize(String(firstMsg[0]).replace(/\.(\d+)\./, ' $1 '))} - ${firstMsg[1]}` : null
    return (
        <Stepper step={stepNo('resume')} total={TOTAL} title="Resume" hint="PDF or DOCX, up to 5 MB. Check and edit what we read."
            onBack={onBack} onNext={next} canNext={!upload.isPending} busy={save.isPending || saveAns.isPending}
            error={fileErr || (typeof note === 'string' ? note : noteText(note)) || fixMsg}>
            <div className="aa-stack" style={{ gap: 0 }}>
                <section className="aa-sec">
                    <div className="aa-row">
                        <label className="aa-btn is-primary aa-upload" htmlFor="aa-resume-file" style={{ cursor: upload.isPending ? 'wait' : 'pointer' }}>
                            {upload.isPending ? 'Reading resume…' : onFile ? 'Replace resume' : 'Upload resume'}
                        </label>
                        <input id="aa-resume-file" type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                            className="aa-sr" onChange={pick} disabled={upload.isPending} />
                        {onFile && !upload.isPending && <span className="aa-ok-line"><CheckCircle2 size={16} aria-hidden="true" /> On file</span>}
                    </div>
                    {onFile && <p className="aa-muted" style={{ margin: 0 }}>Name, phone and links go to the next page, where you can edit them.</p>}
                </section>
                {onFile && (
                    <>
                        <section className="aa-sec" aria-labelledby="rs-exp">
                            <h3 id="rs-exp" className="aa-sec-title">Work experience</h3>
                            <p className="aa-sec-hint">Newest first. Forms copy these into &ldquo;past experience&rdquo;. Freshers can leave this empty.</p>
                            <ExperienceEditor list={exp} onChange={(v) => setDraft({ ...d, experience: v })} errors={errors} tried={tried} />
                        </section>
                        <section className="aa-sec" aria-labelledby="rs-edu">
                            <h3 id="rs-edu" className="aa-sec-title">Education</h3>
                            <p className="aa-sec-hint">Add every degree (e.g. B.Tech and M.Tech). We answer forms with the highest one you have finished.</p>
                            <EducationEditor list={edu} onChange={(v) => setDraft({ ...d, education: v })} errors={errors} tried={tried} />
                        </section>
                        <section className="aa-sec" aria-labelledby="rs-skills">
                            <h3 id="rs-skills" className="aa-sec-title">Skills<span className="aa-req" aria-hidden> *</span></h3>
                            <SkillChips id="draft-skills" values={skills} onChange={(v) => setDraft({ ...d, skills: v })} options={SKILLS} max={MAX_SKILLS}
                                invalid={!!(tried && errors.skills)} />
                            <FieldError msg={tried ? errors.skills : null} />
                        </section>
                    </>
                )}
            </div>
        </Stepper>
    )
}

// ── Steps 3-5: answer pages (whole groups per page, titled sections, one grid) ─────────────
function AnswersPage({ page, me, draft, onNext, onBack, done, go }) {
    const answersQ = useAnswers()
    const save = useSaveAnswers(INLINE)
    const saveProfile = useSaveProfile(INLINE)
    const navigate = useNavigate()
    const [params] = useSearchParams()
    const [values, setValues] = useState(null)
    const [touched, setTouched] = useState({})
    const [tried, setTried] = useState(false)
    const [serverErr, setServerErr] = useState({})
    const [note, setNote] = useState(null)
    const [clearedNote, setClearedNote] = useState(null)
    // finish page extras
    const email = me?.email || {}
    const [contact, setContact] = useState(email.contact_email || '')
    const [alertEmail, setAlertEmail] = useState((me?.alert_prefs || {}).email !== false)
    const [consent, setConsent] = useState(false)
    const isFinish = page === 'finish'

    const all = useMemo(() => (answersQ.data?.questions || []).filter((q) => SCHEMA_BY_KEY.has(q.key)), [answersQ.data])
    const questions = useMemo(() => all.filter((q) => pageOfQuestion(q) === page), [all, page])
    const groups = useMemo(() => (PAGE_GROUPS[page] || []).map((name) => ({ name, list: questions.filter((q) => q.group === name) })).filter((g) => g.list.length), [questions, page])
    const { values: clean, errors } = useMemo(() => validateSetupAnswers(values || {}), [values])
    const warnings = useMemo(() => softWarnings(values || {}), [values])
    const focusField = params.get('field')

    useEffect(() => {
        if (!answersQ.data || values !== null) return
        setValues(seedAnswers(answersQ.data.answers, draft, all, prefsJson(me), { applyCountry: me?.apply_country, profileCountry: me?.profile_country }))
    }, [answersQ.data, draft, all, values, me])
    useEffect(() => {
        if (!focusField || values === null) return
        const el = document.getElementById(`ans-${focusField}`)
        if (el) { el.scrollIntoView({ block: 'center' }); el.focus?.() }
    }, [focusField, values])

    if (answersQ.isLoading || (answersQ.data && values === null)) return <LoadingState label="Loading questions…" />
    if (answersQ.isError) return <ErrorState err={answersQ.error} onRetry={() => answersQ.refetch()} title="Could not load questions" />

    const visible = questions.filter((q) => isShown(q, values))
    const pageErrs = Object.fromEntries(visible.filter((q) => errors[q.key]).map((q) => [q.key, errors[q.key]]))
    const { blocking, cleared: optionalBad } = splitOptionalErrors(pageErrs, clean)
    const blockList = visible.filter((q) => blocking[q.key])
    const shownErr = (k) => serverErr[k] || (touched[k] || tried ? errors[k] : null)
    const answered = visible.filter((q) => clean[q.key] && !errors[q.key]).length
    const openStep = isFinish ? SETUP_ORDER.slice(0, -1).find((id) => !done[id]) : null
    const value = contact.trim()
    const emailErr = !isFinish ? null : !value ? 'Enter the email we should alert.' : value.length > 254 || !EMAIL_RE.test(value) ? 'Enter a valid email, e.g. you@gmail.com.' : null

    const focusFirst = (keys) => {
        const key = visible.map((q) => q.key).find((k) => keys.includes(k))
        const el = key && document.getElementById(`ans-${key}`)
        if (el) { el.scrollIntoView({ block: 'center' }); el.focus?.() }
    }
    const setVal = (key, v) => {
        setValues((s) => {
            const nextV = { ...s, [key]: v }
            // a last working day sets the notice period to the days left (still editable)
            if (key === 'facts.last_working_day' && /^\d{4}-\d{2}-\d{2}$/.test(v || '')) {
                const days = Math.round((new Date(`${v}T00:00:00`) - new Date(new Date().toDateString())) / 86400000)
                if (days >= 0 && days <= 180) nextV['facts.notice_period_days'] = String(days)
            }
            return nextV
        })
        if (serverErr[key]) setServerErr((s) => ({ ...s, [key]: null }))
    }

    async function next() {
        setNote(null)
        setClearedNote(null)
        setTried(true)
        if (blockList.length) { focusFirst(blockList.map((q) => q.key)); return }
        if (isFinish && (openStep || emailErr || !consent)) return
        const out = {}
        for (const q of questions) {
            if (!isShown(q, values)) { if (answersQ.data?.answers?.[q.key]) out[q.key] = null; continue }   // hidden: clear what was saved
            if (clean[q.key]) out[q.key] = clean[q.key]
        }
        for (const c of optionalBad) out[c.key] = null
        try {
            let fromServer = []
            if (Object.keys(out).length) {
                const d = await save.mutateAsync(out)
                fromServer = Object.entries((d && d.cleared) || {}).filter(([k]) => !optionalBad.some((c) => c.key === k))
                    .map(([key, message]) => ({ key, label: SCHEMA_BY_KEY.get(key)?.label || key, message: String(message).replace(/^[^:]*:\s*/, '') }))
            }
            const gone = [...optionalBad, ...fromServer]
            if (gone.length) {
                setValues((s) => ({ ...s, ...Object.fromEntries(gone.map((c) => [c.key, ''])) }))
                setClearedNote(`Left empty: ${gone.map((c) => `${c.label} (${c.message.replace(/\.$/, '')})`).join('; ')}. You can add it later.`)
            }
            if (isFinish) {
                await saveProfile.mutateAsync({ email_mode: 'inbox', contact_email: value, alert_prefs: { email: alertEmail }, consent: true, onboarding_done: true })
                toast.success('Setup complete.')
                writeSetupStep(null)
                navigate('/autoapply/buy')
                return
            }
            onNext()
        } catch (error) {
            const fields = serverFields(error) || {}
            setServerErr(fields)
            setNote(error)
            focusFirst(Object.keys(fields))
        }
    }

    const address = email.address || (email.alias ? `${email.alias}@apply.vloombox.in` : '')
    const pt = PAGE_TITLES[page]
    const err = noteText(note)
        || (tried && blockList.length ? `${blockList.length} to fix: ${blockList[0].label}` : null)
        || (openStep ? `Finish ${SETUP_LABELS[openStep]} first.` : null)
        || (tried && isFinish ? emailErr || (!consent ? 'Tick the consent box to finish.' : null) : null)
    const eds = entryList(draft?.education)

    return (
        <Stepper step={stepNo(page)} total={TOTAL} title={pt.title} hint={`${pt.hint} ${answered} of ${visible.length} answered.`}
            onBack={onBack} onNext={next} busy={save.isPending || saveProfile.isPending}
            nextLabel={isFinish ? 'Finish setup' : 'Continue'} canNext={!openStep} error={err}>
            {clearedNote && <p className="field-hint" role="status" style={{ marginBottom: 12 }}>{clearedNote}</p>}
            {groups.map((g) => (
                <section key={g.name} className="aa-sec" aria-label={g.name}>
                    <h3 className="aa-sec-title">{g.name}</h3>
                    {g.name === 'Education' && eds.length > 0 && (
                        <p className="aa-sec-hint">
                            From your resume: {eds.map((e) => `${e.degree}${e.field ? ` ${e.field}` : ''}${e.end_year ? ` (${e.pursuing ? 'expected ' : ''}${e.end_year})` : ''}`).join(' · ')}.
                            {' '}Below is the degree forms will get. <button type="button" className="aa-link-btn" style={{ color: 'var(--pop)' }} onClick={() => go('resume')}>Edit degrees</button>
                        </p>
                    )}
                    <div className="aa-form2">
                        {g.list.filter((q) => isShown(q, values)).map((q) => (
                            <AnswerInput key={q.key} q={q} value={values[q.key]} values={values} error={shownErr(q.key)} warning={warnings[q.key]}
                                onChange={(v) => setVal(q.key, v)} onBlur={() => setTouched((t) => ({ ...t, [q.key]: true }))} />
                        ))}
                    </div>
                </section>
            ))}
            {isFinish && (
                <section className="aa-sec" aria-label="Alerts and consent">
                    <h3 className="aa-sec-title">Alerts</h3>
                    <div className="aa-form2">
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
                </section>
            )}
        </Stepper>
    )
}

/** Clickable step list under the page header: where you are, what is done, jump back to any open step. */
function StepNav({ current, done, unlocked, go }) {
    return (
        <ol className="aa-stepnav" aria-label="Setup steps">
            {SETUP_ORDER.map((id, i) => {
                const on = id === current
                const can = unlocked(i)
                return (
                    <li key={id}>
                        <button type="button" className={`aa-stepnav-btn${on ? ' is-on' : ''}${done[id] ? ' is-done' : ''}`} aria-current={on ? 'step' : undefined}
                            disabled={!can} onClick={() => go(id)}>
                            <span className="aa-stepnav-n" aria-hidden="true">{done[id] && !on ? '✓' : i + 1}</span>
                            <span className="aa-stepnav-l">{SETUP_LABELS[id]}</span>
                        </button>
                    </li>
                )
            })}
        </ol>
    )
}

export default function SetupSection({ initialStep = null }) {
    const me = useAutoApplyMe()
    const answersQ = useAnswers()
    const [params, setParams] = useSearchParams()
    const rawWanted = params.get('step') || initialStep
    const fieldParam = params.get('field')
    // an old "answers" link with ?field= opens the page that holds that field
    const wanted = rawWanted === 'answers' && fieldParam && SCHEMA_BY_KEY.get(fieldParam) ? pageOfQuestion(SCHEMA_BY_KEY.get(fieldParam)) : STEP_ALIAS[rawWanted] || rawWanted
    const [draft, setDraft] = useState(null)

    useEffect(() => {
        if (me.data && draft === null) {
            const p = profileJson(me.data)
            setDraft(Object.keys(p).length ? p : {})
        }
    }, [me.data, draft])

    const m = me.data || {}
    const prof = profileJson(m)
    const pf = m.prefs || {}
    const missing = (m.readiness?.missing || m.profile_check?.missing || []).map((x) => (x && typeof x === 'object' ? x.key : String(x || '')))
    const resumeDone = !!(m.resume_path || prof.resume_path) && !missing.includes('resume') && entryList(prof.education).length > 0
    const saved = answersQ.data?.answers || {}
    const ansErrors = answersQ.data ? validateSetupAnswers(saved).errors : null
    const pageHasErr = (pg) => !ansErrors || Object.keys(ansErrors).some((k) => {
        const q = SCHEMA_BY_KEY.get(k)
        return q && pageOfQuestion(q) === pg && isShown(q, saved)
    })
    const done = {
        role: Array.isArray(pf.titles) && pf.titles.length > 0 && Array.isArray(pf.locations) && pf.locations.length > 0 && !pageHasErr('role'),
        resume: resumeDone,
        about: !pageHasErr('about'),
        work: !pageHasErr('work'),
        finish: !!(m.consent_at && m.onboarding_done) && !missing.includes('email') && !pageHasErr('finish'),
    }
    const allDone = SETUP_ORDER.every((id) => done[id])
    const [reached, setReached] = useState(0)
    const unlocked = (i) => i === 0 || i <= reached || SETUP_ORDER.slice(0, i).every((id) => done[id])
    const firstOpen = Math.max(0, SETUP_ORDER.findIndex((id) => !done[id]))
    const stepId = SETUP_ORDER.includes(wanted) ? wanted : SETUP_ORDER[allDone ? SETUP_ORDER.length - 1 : firstOpen]
    const idx = SETUP_ORDER.indexOf(stepId)

    const setStep = (id, replace = false) => { setParams(fieldParam && id === wanted ? { step: id, field: fieldParam } : { step: id }, { replace }); window.scrollTo?.(0, 0) }
    const go = (id) => { const i = SETUP_ORDER.indexOf(id); if (i >= 0 && unlocked(i)) setStep(id) }
    const next = () => {
        if (idx < SETUP_ORDER.length - 1) {
            setReached((r) => Math.max(r, idx + 1))
            setStep(SETUP_ORDER[idx + 1])
        }
    }
    const back = idx > 0 ? () => setStep(SETUP_ORDER[idx - 1]) : undefined

    // pin the open step in the URL (a derived "first unfinished" step would jump ahead mid-save)
    useEffect(() => {
        if (me.data && answersQ.data && wanted !== stepId) setStep(stepId, true)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [me.data, answersQ.data, wanted])
    useEffect(() => {
        if (me.data && answersQ.data && !unlocked(idx)) setStep(SETUP_ORDER[firstOpen], true)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [me.data, answersQ.data, idx])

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
            <StepNav current={stepId} done={done} unlocked={unlocked} go={go} />
            {stepId === 'role' && <RoleStep key="role" me={me.data} onNext={next} draft={draft} />}
            {stepId === 'resume' && <ResumeStep me={me.data} onNext={next} onBack={back} draft={draft || {}} setDraft={setDraft} />}
            {(stepId === 'about' || stepId === 'work' || stepId === 'finish') && (
                <AnswersPage key={stepId} page={stepId} me={me.data} draft={draft} onNext={next} onBack={back} done={done} go={go} />
            )}
        </div>
    )
}
