import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ExternalLink } from 'lucide-react'
import { EmptyState, ErrorState, LoadingState } from '../../components/shared/states'
import { GuideNextCta } from '../../components/onboarding/AAProgressGuide'
import { PageHeader, StatusBanner, Stepper } from '../../components/ui'
import { mergeAnswers, stepAfterChange } from '../../lib/needsYouForm'
import { useNeedsYouForm, useSaveNeedsYouForm } from '../../lib/useAutoApply'
import { AALayout, setupLinkFor } from './ui'
import { FieldError, SelectWithOther } from './inputs'
import { checkKind } from '../../../lib/autoapply/answerTypes.js'
import { SCHEMA_BY_KEY, checkAnswer } from '../../../lib/autoapply/setupOptions.js'
import { safeHref } from './InterviewCard'
import './needsyou.css'

// Answers needed = ONE form at the end of a pack: every detail that was missing across all the application forms
// we could not submit (deduped), one block per site that needs an account step, and "did it go through?"
// checks. Shown as a stepper, one group per screen; the last Continue saves everything once: answers go to
// your saved answers and those applications are retried.

/** Inline check of one field's answer (same rules as the server). null = fine / blank. */
export function fieldError(field, raw) {
    const v = String(raw ?? '').trim()
    if (!v) return null
    const std = SCHEMA_BY_KEY.get(field.key)
    if (std) {
        const r = checkAnswer(std, v)
        return r.ok ? null : r.message
    }
    // a choice must be one of the site's own options (radio / Yes-No included); numbers must be numbers
    const opts = field.options || []
    if (['select', 'radio', 'yesno'].includes(field.type) && opts.length && !field.allow_other
        && !opts.some((o) => String(o.value).trim().toLowerCase() === v.toLowerCase())) return 'Choose one of the options.'
    if (field.type === 'multiselect' && opts.length) {
        const bad = v.split(',').map((x) => x.trim()).filter(Boolean).find((x) => !opts.some((o) => String(o.value).trim().toLowerCase() === x.toLowerCase()))
        if (bad) return 'Choose from the options.'
    }
    const kind = field.type === 'radio' ? 'select' : field.type
    const r = checkKind(kind, v, {
        min: field.min ?? undefined, max: field.max ?? undefined, options: field.options || [], allowOther: !!field.allow_other,
        maxLength: field.max_length, pattern: field.pattern || undefined,
    })
    return r.ok ? null : r.message
}

export function Control({ field, value, onChange, error }) {
    const id = `ny-f-${field.id}`
    const common = { id, name: field.id, 'aria-describedby': `${id}-h${error ? ` ${id}-e` : ''}`, 'aria-invalid': !!error }
    const opts = field.options || []
    switch (field.type) {
        case 'yesno':
            return (
                <div className="ny-seg" role="radiogroup" aria-labelledby={`${id}-l`}>
                    {opts.map((o) => (
                        <label key={o.value} className={`ny-seg-opt${String(value) === String(o.value) ? ' is-on' : ''}`}>
                            <input type="radio" name={field.id} value={o.value} checked={String(value) === String(o.value)} onChange={() => onChange(o.value)} />
                            {o.label}
                        </label>
                    ))}
                </div>
            )
        case 'radio':
            return (
                <div className="ny-multi" role="radiogroup" aria-labelledby={`${id}-l`}>
                    {opts.map((o) => (
                        <label key={o.value} className="ny-check">
                            <input type="radio" name={field.id} value={o.value} checked={String(value) === String(o.value)} onChange={() => onChange(o.value)} /> {o.label}
                        </label>
                    ))}
                </div>
            )
        case 'select':
            if (field.allow_other) {
                return <SelectWithOther id={id} value={value ?? ''} onChange={onChange} options={opts} invalid={!!error} describedBy={common['aria-describedby']}
                    check={(t) => fieldError(field, t)} />
            }
            return (
                <select {...common} className="input-field provider-select" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
                    <option value="">Choose…</option>
                    {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
            )
        case 'multiselect': {
            const picked = String(value || '').split(',').map((s) => s.trim()).filter(Boolean)
            const toggle = (v) => onChange((picked.includes(v) ? picked.filter((x) => x !== v) : [...picked, v]).join(','))
            return (
                <div className="ny-multi" role="group" aria-labelledby={`${id}-l`}>
                    {opts.map((o) => (
                        <label key={o.value} className="ny-check">
                            <input type="checkbox" checked={picked.includes(o.value)} onChange={() => toggle(o.value)} /> {o.label}
                        </label>
                    ))}
                </div>
            )
        }
        case 'date':
            return <input {...common} type="date" className="input-field" min="1940-01-01" max="2100-12-31" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
        case 'number':
            return <input {...common} type="number" min={field.min ?? 0} max={field.max ?? undefined} step="any" inputMode="decimal" className="input-field" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
        case 'email':
            return <input {...common} type="email" inputMode="email" autoComplete="email" maxLength={254} className="input-field" value={value ?? ''} placeholder="you@example.com" onChange={(e) => onChange(e.target.value)} />
        case 'tel':
            return <input {...common} type="tel" inputMode="tel" autoComplete="tel" maxLength={20} className="input-field" value={value ?? ''} placeholder="+91 98765 43210" onChange={(e) => onChange(e.target.value)} />
        case 'url':
            return <input {...common} type="url" inputMode="url" maxLength={300} className="input-field" value={value ?? ''} placeholder="https://" onChange={(e) => onChange(e.target.value)} />
        case 'textarea':
            return <textarea {...common} className="input-field ny-textarea" rows={4} maxLength={field.max_length} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
        default:
            return <input {...common} className="input-field" maxLength={field.max_length} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
    }
}

const FIELDS_PER_SCREEN = 3

export default function NeedsYouPage() {
    const q = useNeedsYouForm()
    const save = useSaveNeedsYouForm()
    const data = q.data
    const fields = useMemo(() => data?.fields || [], [data])
    const profile = data?.profile || null

    const [answers, setAnswers] = useState({})
    const [step, setStep] = useState(1)
    const [saved, setSaved] = useState(false)
    const [tried, setTried] = useState({})           // screen index -> Continue was pressed
    // the server can send other questions while the user types: keep their answers and the questions they are on
    const shownIds = useRef([])
    const formKey = JSON.stringify(fields.map((f) => f.id))
    useEffect(() => {
        const ids = fields.map((f) => f.id)
        const before = shownIds.current
        shownIds.current = ids
        setAnswers((a) => mergeAnswers(a, fields))
        setStep((s) => stepAfterChange(before, ids, s, FIELDS_PER_SCREEN))
        setTried({})
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [formKey])

    const errorOf = (f) => fieldError(f, answers[f.id])
    const filled = fields.filter((f) => String(answers[f.id] ?? '').trim()).length
    const anything = filled > 0
    const empty = fields.length === 0

    // one group per screen: details in threes, then each site, then the manual sites, then "did it go through?"
    const screens = []
    for (let i = 0; i < fields.length; i += FIELDS_PER_SCREEN) screens.push({ kind: 'fields', list: fields.slice(i, i + FIELDS_PER_SCREEN) })
    const total = screens.length
    const k = Math.min(step, Math.max(1, total))
    const cur = screens[k - 1]
    const last = k >= total

    function submit() {
        if (save.isPending || !anything) return
        const bad = fields.find((f) => errorOf(f))
        if (bad) {
            const idx = Math.floor(fields.indexOf(bad) / FIELDS_PER_SCREEN) + 1
            setTried((t) => ({ ...t, [idx]: true }))
            setStep(idx)
            return
        }
        const body = { answers: {}, remember: true }
        for (const f of fields) {
            const v = String(answers[f.id] ?? '').trim()
            if (v) body.answers[f.id] = v
        }
        save.mutate(body, { onSuccess: () => setSaved(true) })
    }

    let title = ''
    let hint = ''
    let body = null
    if (cur?.kind === 'fields') {
        title = 'A few details'
        hint = `${filled} of ${fields.length} answered. Blank ones can wait.`
        body = (
            <div className="aa-stack" style={{ gap: 18 }}>
                {cur.list.map((f) => {
                    const id = `ny-f-${f.id}`
                    const err = answers[f.id] !== undefined && (tried[k] || String(answers[f.id] ?? '').length > 0) ? errorOf(f) : null
                    const blankRequired = tried[k] && f.required && !String(answers[f.id] ?? '').trim()
                    return (
                        <div key={f.id} className="aa-field ny-field">
                            <label id={`${id}-l`} htmlFor={id} className="field-label ny-label">{f.label}{f.required && <span className="aa-req" aria-hidden> *</span>}</label>
                            <Control field={f} value={answers[f.id]} error={err} onChange={(v) => setAnswers((a) => ({ ...a, [f.id]: v }))} />
                            <FieldError id={`${id}-e`} msg={err} />
                            {blankRequired && !err && <div className="field-hint">The site needs this. Answer it, or we retry the job without it later.</div>}
                            {f.jobs?.length > 0 && (
                                <div className="field-hint">
                                    {f.jobs.slice(0, 2).map((j) => [j.company, j.title].filter(Boolean).join(' · ')).join('; ')}
                                    {(f.job_count || f.jobs.length) > 2 ? ` +${(f.job_count || f.jobs.length) - 2} more` : ''}
                                </div>
                            )}
                            <div id={`${id}-h`} className="field-hint">
                                {(f.job_count || f.count) > 1 ? `Used for ${f.job_count || f.count} jobs` : 'Used for 1 job'}
                                {f.help ? `. ${f.help}` : ''}
                                {f.note ? `. ${f.note}` : ''}
                            </div>
                        </div>
                    )
                })}
                <p className="field-hint" style={{ margin: 0 }}>
                    Saved for your next applications. <Link to="/autoapply/answers" style={{ color: 'var(--pop)' }}>Manage saved answers</Link>
                </p>
            </div>
        )
    }

    const missingCount = (profile?.missing || []).length
    return (
        <AALayout gate>
            <PageHeader section="autoapply" title="Answers needed" subtitle="Answer once. We use it for your next applications." back={{ to: '/autoapply', label: 'Auto Apply' }} />
            {q.isLoading ? (
                <LoadingState label="Loading…" />
            ) : q.isError ? (
                <ErrorState err={q.error} onRetry={() => q.refetch()} title="Could not load" />
            ) : (
                <>
                    {profile && (
                        <div className="aa-gap">
                            <StatusBanner tone="warn" text={`A pack waits for your profile: ${missingCount} item${missingCount === 1 ? '' : 's'} missing`}
                                action={{ label: 'Fix', to: setupLinkFor(profile.missing) }} />
                        </div>
                    )}
                    {empty ? (
                        <EmptyState
                            icon="✅"
                            title={saved ? 'Saved. We will use these next time.' : 'No questions for you'}
                            message="When a job asks something we don't know, it shows up here. Your answer is used for your next applications."
                            action={<GuideNextCta fallback={{ to: '/autoapply', label: 'Back to Auto Apply' }} />}
                        />
                    ) : (
                        <Stepper section="autoapply" step={k} total={total} title={title} hint={hint}
                            onBack={k > 1 ? () => setStep(k - 1) : undefined}
                            onNext={() => {
                                if (cur?.kind === 'fields' && cur.list.some((f) => errorOf(f))) { setTried((t) => ({ ...t, [k]: true })); return }
                                if (last) submit(); else setStep(k + 1)
                            }}
                            canNext={!last || anything} busy={save.isPending}
                            nextLabel={last ? 'Save and retry' : 'Continue'}
                            error={cur?.kind === 'fields' && tried[k] && cur.list.some((f) => errorOf(f)) ? 'Fix the highlighted answers to continue.' : null}>
                            {body}
                        </Stepper>
                    )}
                </>
            )}
        </AALayout>
    )
}
