import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Check, Plus, X } from 'lucide-react'
import { LOCATION_OPTIONS, locationUiOptions } from '../../../lib/autoapply/setupOptions.js'
import { EVENTS, track } from '../../lib/analytics'
import { fieldErrors, useCompleteOnboarding, useRoleCatalog, useSaveStep, useSkipOnboarding } from '../../lib/allRoles'
import { POPULAR_FIELDS, canAdd, norm, searchFields, searchRoles } from '../../lib/roleSearch'
import { errorText } from '../../lib/errorText'
import { AllRolesGate, BackButton, Btn, Chevron, Err, Failed, Heading, Logo, OfflineNote, RadioRows, SearchBox, Segmented, Skeleton, Top, useFullScreen } from '../apply/kit'
import { useResumeFile } from '../apply/useResumeFile'
import ChoicePage from './ChoicePage'
import { STEPS, START, guardStep, openStep, stepPath } from './flow'
import { markSkipped } from './session'

const GOALS = [
    { value: 'apply', label: 'Applying to jobs', sub: 'We find matching jobs and submit the applications' },
    { value: 'prepare', label: 'Preparing for tech interviews', sub: 'DSA, system design and low-level design' },
    { value: 'both', label: 'Both' },
]
const COUNTRIES = [{ value: 'IN', label: 'India' }, { value: 'US', label: 'United States' }, { value: 'EU', label: 'Europe' }]
const YEARS = [['0', '0'], ['1-2', '1–2'], ['3-5', '3–5'], ['6-9', '6–9'], ['10+', '10+']].map(([value, label]) => ({ value, label }))

/** ?edit=1: one step opened from Me or the batch pages. It saves and goes back instead of walking through the rest. */
const useEditing = () => useSearchParams()[0].get('edit') === '1'

/** Shared frame: progress, Back, Skip, one button. */
function Step({ n, title, sub, children, onNext, busy, disabled, error, extra, nextLabel = 'Continue' }) {
    const skip = useSkipOnboarding()
    const navigate = useNavigate()
    const editing = useEditing()
    useEffect(() => { track(EVENTS.ONBOARDING_STEP_VIEWED, { step: n }) }, [n])
    async function onSkip() {
        track(EVENTS.ONBOARDING_SKIPPED, { step: n })
        markSkipped()
        try { await skip.mutateAsync() } catch { /* asked again next visit */ }
        navigate('/', { replace: true })
    }
    return (
        <div className="vr">
            <Top left={editing ? <BackButton to="/apply/me" /> : n === 1 ? <Logo /> : <BackButton to={stepPath(n - 1)} />} mid={editing ? null : `Step ${n} of ${STEPS}`}
                right={!editing && <button type="button" className="vr-tbtn is-end" onClick={onSkip} disabled={skip.isPending}>Skip</button>} />
            {!editing && <div className="vr-prog" aria-hidden="true">{Array.from({ length: STEPS }, (_, i) => <span key={i} className={i < n ? 'is-on' : undefined} />)}</div>}
            <OfflineNote />
            <main className="vr-body">
                <div className="vr-head"><Heading focusKey={n}>{title}</Heading>{sub && <p className="vr-sub">{sub}</p>}</div>
                {children}
            </main>
            <footer className="vr-foot">
                <Err>{error}</Err>
                <Btn onClick={onNext} busy={busy} disabled={disabled}>{editing ? 'Save' : nextLabel}</Btn>
                {extra}
            </footer>
        </div>
    )
}

function useStep(n) {
    const save = useSaveStep()
    const navigate = useNavigate()
    const { key } = useLocation()
    const editing = useEditing()
    const [err, setErr] = useState(null)
    async function next(body) {
        setErr(null)
        try {
            await save.mutateAsync({ step: n, ...body })
            track(EVENTS.ONBOARDING_STEP_SAVED, { step: n })
            if (!editing) navigate(stepPath(n + 1))
            else if (key !== 'default') navigate(-1)
            else navigate('/apply/me', { replace: true })
        } catch (e) { setErr(e) }
    }
    const fields = fieldErrors(err)
    return { next, busy: save.isPending, fields, error: err && !Object.keys(fields).length ? errorText(err) : null, clear: () => setErr(null) }
}

function GoalStep({ row }) {
    const s = useStep(1)
    const [goal, setGoal] = useState(row?.goal || null)
    return (
        <Step n={1} title="What do you need help with?" sub="We use this to set up your account. You can change it later."
            onNext={() => s.next({ goal })} busy={s.busy} disabled={!goal} error={s.error}>
            <RadioRows name="goal" legend="What do you need help with?" options={GOALS} value={goal} onChange={(v) => { setGoal(v); s.clear() }} error={s.fields.goal} />
        </Step>
    )
}

function FieldStep({ row }) {
    const s = useStep(2)
    const cat = useRoleCatalog()
    const [field, setField] = useState(row?.field_id || null)
    const [q, setQ] = useState('')
    const [all, setAll] = useState(() => !!row?.field_id && !POPULAR_FIELDS.includes(row.field_id))
    const fields = cat.data?.fields || []
    const list = q ? searchFields(fields, q) : all ? fields : POPULAR_FIELDS.map((id) => fields.find((f) => f.id === id)).filter(Boolean)
    return (
        <Step n={2} title="What field do you work in?" onNext={() => s.next({ field_id: field })} busy={s.busy} disabled={!field || !cat.data} error={s.error}>
            <SearchBox id="field-q" label="Search fields" placeholder="Search fields" value={q} onChange={setQ} />
            {cat.isError ? <Failed err={cat.error} onRetry={cat.refetch} /> : !cat.data ? <Skeleton rows={7} /> : (
                <div>
                    {list.length > 0
                        ? <RadioRows name="field" legend="Field" options={list.map((f) => ({ value: f.id, label: f.label }))} value={field} onChange={(v) => { setField(v); s.clear() }} error={s.fields.field_id} />
                        : <p className="vr-sub" role="status">No field called “{q}”. Pick the closest one. On the next step you can type any role.</p>}
                    {!q && !all && <button type="button" className="vr-link" onClick={() => setAll(true)}>Show all {fields.length} fields</button>}
                    {(q && !list.length) && <button type="button" className="vr-link" onClick={() => { setQ(''); setAll(true) }}>Show all {fields.length} fields</button>}
                </div>
            )}
        </Step>
    )
}

const FIRST = 8
function RoleStep({ row }) {
    const s = useStep(3)
    const cat = useRoleCatalog()
    const [roles, setRoles] = useState(row?.roles || [])
    const [q, setQ] = useState('')
    const [open, setOpen] = useState(false)           // all roles of the shown field
    const [browse, setBrowse] = useState(false)       // list of the other fields
    const [fieldId, setFieldId] = useState(row?.field_id)
    const [said, setSaid] = useState('')
    const fields = useMemo(() => cat.data?.fields || [], [cat.data])
    const max = cat.data?.max_picks || 5
    const full = roles.length >= max
    const field = fields.find((f) => f.id === fieldId) || fields[0]
    const count = useMemo(() => new Set(fields.flatMap((f) => f.roles)).size, [fields])
    const hits = useMemo(() => searchRoles(fields, q, { fieldId: row?.field_id }), [fields, q, row?.field_id])
    const typed = canAdd(fields, q, roles)
    const has = (r) => roles.some((x) => x.toLowerCase() === r.toLowerCase())
    function toggle(r) {
        s.clear()
        if (has(r)) { setRoles(roles.filter((x) => x.toLowerCase() !== r.toLowerCase())); setSaid(`${r} removed`); return }
        if (full) { setSaid(`You can pick up to ${max}. Remove one first.`); return }
        setRoles([...roles, r]); setSaid(`${r} added, ${roles.length + 1} of ${max}`)
    }
    const addTyped = () => { if (typed && !full) { toggle(typed); setQ('') } }
    const onEnter = () => { const exact = hits.find((h) => norm(h.role) === norm(q)); if (exact) { if (!has(exact.role)) toggle(exact.role); setQ('') } else addTyped() }
    const shown = field ? (open ? field.roles : field.roles.slice(0, FIRST)) : []

    return (
        <Step n={3} title="Which roles do you want?" sub={`Pick up to ${max}. We look for other names for the same job too.`}
            onNext={() => s.next({ roles })} busy={s.busy} disabled={!roles.length} error={s.fields.roles || s.error}>
            <SearchBox id="role-q" label="Search roles or type your own" placeholder={count ? `Search ${count} roles or type your own` : 'Search roles or type your own'} value={q} onChange={setQ} onEnter={onEnter} />
            <p className="sys-sr" role="status">{said}</p>
            {roles.length > 0 && (
                <section className="vr-sec" aria-label="Your roles">
                    <div className="vr-sec-h"><h2>Your roles</h2><span className="vr-small">{roles.length} of {max}</span></div>
                    <div className="vr-chips">
                        {roles.map((r) => <button key={r} type="button" className="vr-chip is-on" aria-label={`Remove ${r}`} onClick={() => toggle(r)}>{r}<X size={16} aria-hidden="true" /></button>)}
                    </div>
                    {full && <p className="vr-small">That is the most you can pick. Remove one to change it.</p>}
                </section>
            )}
            {cat.isError ? (
                <>
                    <Failed err={cat.error} onRetry={cat.refetch} title="The list of roles did not load" />
                    {typed && <button type="button" className="vr-link" onClick={addTyped} disabled={full}>Add “{typed}”</button>}
                </>
            ) : !cat.data ? <Skeleton rows={5} /> : q.trim() ? (
                <section className="vr-sec" aria-label="Search results">
                    <ul className="vr-list">
                        {typed && (
                            <li><button type="button" className="vr-row" onClick={addTyped} disabled={full}>
                                <Plus size={20} aria-hidden="true" style={{ color: 'var(--vr-link)', flex: 'none' }} />
                                <span className="vr-row-t"><strong>Add “{typed}”</strong><small>Use exactly what you typed</small></span>
                            </button></li>
                        )}
                        {hits.map((h) => (
                            <li key={h.role}><button type="button" className="vr-row" aria-pressed={has(h.role)} disabled={full && !has(h.role)} onClick={() => toggle(h.role)}>
                                <span className="vr-row-t">{h.role}</span>
                                {has(h.role) ? <Check size={18} aria-hidden="true" style={{ color: 'var(--vr-link)', flex: 'none' }} /> : <span className="vr-row-e" style={{ maxWidth: '45%' }}>{h.label}</span>}
                            </button></li>
                        ))}
                    </ul>
                    <p className="vr-small">Cannot find your role? Type it. We search the job list for it either way.</p>
                </section>
            ) : browse ? (
                <section className="vr-sec">
                    <h2>Other fields</h2>
                    <ul className="vr-list">
                        {fields.filter((f) => f.id !== field?.id).map((f) => (
                            <li key={f.id}><button type="button" className="vr-row" onClick={() => { setFieldId(f.id); setBrowse(false); setOpen(true); window.scrollTo(0, 0) }}>
                                <span className="vr-row-t">{f.label}</span><span className="vr-row-e">{f.roles.length}</span><Chevron />
                            </button></li>
                        ))}
                    </ul>
                </section>
            ) : field && (
                <section className="vr-sec">
                    <h2>{field.label}</h2>
                    <div className="vr-chips">
                        {shown.filter((r) => !has(r)).map((r) => <button key={r} type="button" className="vr-chip" disabled={full} onClick={() => toggle(r)}>{r}</button>)}
                    </div>
                    <div style={{ display: 'grid', justifyItems: 'start' }}>
                        {!open && field.roles.length > FIRST && <button type="button" className="vr-link" onClick={() => setOpen(true)}>Show all {field.roles.length} in {field.label.toLowerCase()}</button>}
                        <button type="button" className="vr-link" onClick={() => setBrowse(true)}>Browse other fields</button>
                    </div>
                </section>
            )}
        </Step>
    )
}

const cityOptions = (country) => {
    const seen = new Set()
    return [...locationUiOptions(country), ...(country === 'IN' ? LOCATION_OPTIONS : [])]
        .filter((o) => o.value !== 'Remote' && !/anywhere|^pan /i.test(`${o.label} ${o.value}`) && !seen.has(o.label.toLowerCase()) && seen.add(o.label.toLowerCase()))
}
const MAX_CITIES = 9
export function CityPicker({ country, cities, onChange, error }) {
    const [adding, setAdding] = useState(false)
    const [t, setT] = useState('')
    const input = useRef(null)
    const opts = useMemo(() => cityOptions(country), [country])
    const text = t.replace(/\s+/g, ' ').trim()
    const add = (v) => { if (v && !cities.some((c) => c.toLowerCase() === v.toLowerCase()) && cities.length < MAX_CITIES) onChange([...cities, v]); setT(''); setAdding(false) }
    const hits = text.length > 1 ? opts.filter((o) => norm(o.label).startsWith(norm(text)) || norm(o.label).split(' ').some((w) => w.startsWith(norm(text)))).slice(0, 6) : []
    useEffect(() => { if (adding) input.current?.focus() }, [adding])
    return (
        <div className="vr-field">
            <h2 className="vr-label">Cities <span className="vr-small">(leave empty for anywhere)</span></h2>
            <div className="vr-chips">
                {cities.map((c) => <button key={c} type="button" className="vr-chip is-on" aria-label={`Remove ${c}`} onClick={() => onChange(cities.filter((x) => x !== c))}>{c}<X size={16} aria-hidden="true" /></button>)}
                {!adding && cities.length < MAX_CITIES && <button type="button" className="vr-chip is-add" onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" />Add city</button>}
            </div>
            {adding && (
                <div>
                    <label className="sys-sr" htmlFor="city-q">City or state</label>
                    <input id="city-q" ref={input} className="vr-input" value={t} maxLength={60} autoComplete="off" placeholder="Type a city or state" onChange={(e) => setT(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') { e.preventDefault(); add(hits[0]?.label.toLowerCase() === text.toLowerCase() ? hits[0].label : text) }
                            if (e.key === 'Escape') { setT(''); setAdding(false) }
                        }} />
                    <ul className="vr-list">
                        {hits.map((o) => <li key={o.value}><button type="button" className="vr-row" onClick={() => add(o.label)}>{o.label}</button></li>)}
                        {text.length > 1 && !hits.some((o) => o.label.toLowerCase() === text.toLowerCase()) && <li><button type="button" className="vr-row" onClick={() => add(text)}><Plus size={18} aria-hidden="true" />Add “{text}”</button></li>}
                    </ul>
                </div>
            )}
            <Err>{error}</Err>
        </div>
    )
}

function WhereStep({ row }) {
    const s = useStep(4)
    const [years, setYears] = useState(row?.years || null)
    const [country, setCountry] = useState(row?.country || 'IN')
    const [cities, setCities] = useState(row?.cities || [])
    const [remote, setRemote] = useState(row?.remote !== false)

    return (
        <Step n={4} title="Your experience and location" onNext={() => s.next({ years, country, cities, remote })} busy={s.busy} disabled={!years} error={s.error}>
            <Segmented name="years" legend="Years of experience" options={YEARS} value={years} onChange={(v) => { setYears(v); s.clear() }} error={s.fields.years} />
            <Segmented name="country" legend="Country you want to work in" options={COUNTRIES} value={country}
                onChange={(v) => { if (v !== country) { setCountry(v); setCities([]) } s.clear() }} error={s.fields.country} />
            <CityPicker country={country} cities={cities} onChange={(v) => { setCities(v); s.clear() }} error={s.fields.cities} />
            <label className="vr-check"><input type="checkbox" checked={remote} onChange={(e) => setRemote(e.target.checked)} /><span>Include remote jobs</span></label>
        </Step>
    )
}

function ResumeStep({ state }) {
    const navigate = useNavigate()
    const save = useSaveStep()
    const done = useCompleteOnboarding()
    const file = useResumeFile()
    const [err, setErr] = useState(null)
    const [over, setOver] = useState(false)
    async function finish(withResume) {
        setErr(null)
        try {
            await save.mutateAsync({ step: 5 })
            const d = await done.mutateAsync()
            track(EVENTS.ONBOARDING_COMPLETED, { experience: d.experience, goal: d.row?.goal, field: d.row?.field_id, roles: d.row?.roles?.length, has_cv: withResume })
            navigate(START)
        } catch (e) {
            const step = e?.body?.error?.step
            if (step) navigate(stepPath(step), { replace: true })
            else setErr(errorText(e))
        }
    }
    const busy = save.isPending || done.isPending
    const has = file.onFile
    return (
        <Step n={5} title="Add your resume" sub="We fill application forms from it, so you type less later." nextLabel={file.busy ? 'Reading your resume' : 'Continue'}
            onNext={() => finish(true)} busy={busy || file.busy} disabled={!has} error={err}
            extra={!has && !file.busy && <button type="button" className="vr-link is-quiet" onClick={() => finish(false)} disabled={busy}>Add it later</button>}>
            <div className="vr-field">
                <label className={`vr-drop${over ? ' is-over' : ''}`} htmlFor="cv" onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
                    onDrop={(e) => { e.preventDefault(); setOver(false); file.pick(e.dataTransfer.files?.[0]) }}>
                    <b>{file.busy ? 'Uploading and reading…' : has ? 'Resume added. Choose another file' : 'Choose a file'}</b>
                    <span className="vr-small">PDF or DOCX, up to 5 MB</span>
                </label>
                <input id="cv" type="file" className="sys-sr" disabled={file.busy} accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    aria-describedby={file.error ? 'cv-err' : undefined} onChange={(e) => { file.pick(e.target.files?.[0]); e.target.value = '' }} />
                <Err id="cv-err">{file.error}</Err>
                <p className="sys-sr" role="status">{file.busy ? 'Reading your resume' : has ? 'Resume added' : ''}</p>
                <p className="vr-small">Only used for your applications. You can replace it any time from Me.</p>
            </div>
            {state.finished && <p className="vr-small">Your other answers are saved.</p>}
        </Step>
    )
}

const PAGES = { 1: GoalStep, 2: FieldStep, 3: RoleStep, 4: WhereStep, 5: ResumeStep }

function Flow({ state }) {
    const { step } = useParams()
    const to = guardStep(step, state)
    useFullScreen()
    useEffect(() => { document.title = 'Set up your account | Vloombox' }, [])
    if (to) return <Navigate to={to} replace />
    if (step === 'start') return <ChoicePage state={state} />
    const Page = PAGES[step]
    return <Page key={step} row={state.row} state={state} open={openStep(state.row)} />
}

export default function WelcomePage() {
    return <AllRolesGate>{(state) => <Flow state={state} />}</AllRolesGate>
}
