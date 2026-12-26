import { useState } from 'react'
import { EmptyState, ErrorState, LoadingState, errorText } from '../../components/shared/states'
import { PageHeader } from '../../components/ui'
import { useDeleteLearnedAnswer, useLearnedAnswers, useUpdateLearnedAnswer } from '../../lib/useAutoApply'
import { AALayout } from './ui'
import { FieldError, OptionChecks } from './inputs'
import { checkKind, splitChoices } from '../../../lib/autoapply/answerTypes.js'
import './needsyou.css'

// Saved answers: the answers you gave on "Answers needed" that we reuse on other applications.
// Each one is edited with the control it was asked with and checked the same way the server checks it.

function check(a, value) {
    const v = String(value ?? '').trim()
    if (!v) return 'Enter an answer, or delete it.'
    const r = checkKind(a.kind, v, { min: a.min ?? undefined, max: a.max ?? undefined, options: a.options || [] })
    return r.ok ? null : r.message
}

function Editor({ a, value, onChange, id, error }) {
    const opts = a.options || []
    const common = { id, 'aria-invalid': !!error, 'aria-describedby': error ? `${id}-e` : undefined }
    if ((a.kind === 'select' || a.kind === 'yesno') && opts.length) {
        const known = opts.some((o) => o.value === value)
        return (
            <select {...common} className="input-field provider-select" value={known ? value : ''} onChange={(e) => onChange(e.target.value)}>
                {!known && <option value="">Choose…</option>}
                {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
        )
    }
    if (a.kind === 'multiselect' && opts.length) return <OptionChecks id={id} labelledBy={`${id}-l`} options={opts} value={splitChoices(value, opts) || []} onChange={(v) => onChange(v.join(','))} describedBy={common['aria-describedby']} />
    if (a.kind === 'number') return <input {...common} type="number" min={a.min ?? 0} max={a.max ?? undefined} step="any" className="input-field" value={value} onChange={(e) => onChange(e.target.value)} />
    if (a.kind === 'email') return <input {...common} type="email" maxLength={254} className="input-field" value={value} onChange={(e) => onChange(e.target.value)} />
    if (a.kind === 'tel') return <input {...common} type="tel" maxLength={20} className="input-field" value={value} onChange={(e) => onChange(e.target.value)} />
    if (a.kind === 'url') return <input {...common} type="url" maxLength={300} className="input-field" value={value} onChange={(e) => onChange(e.target.value)} />
    if (a.kind === 'date') return <input {...common} type="date" className="input-field" value={value} onChange={(e) => onChange(e.target.value)} />
    if (a.kind === 'textarea') return <textarea {...common} className="input-field ny-textarea" rows={4} maxLength={2000} value={value} onChange={(e) => onChange(e.target.value)} />
    return <input {...common} className="input-field" maxLength={500} value={value} onChange={(e) => onChange(e.target.value)} />
}

function Row({ a }) {
    const update = useUpdateLearnedAnswer({ meta: { inlineError: true, success: 'Saved.' } })
    const del = useDeleteLearnedAnswer({ meta: { success: 'Deleted.' } })
    const [value, setValue] = useState(a.answer || '')
    const [touched, setTouched] = useState(false)
    const [confirm, setConfirm] = useState(false)
    const id = `sa-${a.key}`
    const err = touched ? check(a, value) : null
    const dirty = value !== (a.answer || '')
    function save() {
        setTouched(true)
        if (check(a, value)) return
        update.mutate({ key: a.key, answer: String(value).trim() })
    }
    return (
        <li className="aa-card" style={{ padding: 12, listStyle: 'none' }}>
            <div className={`aa-field${err ? ' is-invalid' : ''}`}>
                {a.locked || a.kind === 'multiselect'
                    ? <span className="field-label" id={`${id}-l`}>{a.label || 'Saved question'}</span>
                    : <label className="field-label" htmlFor={id}>{a.label || 'Saved question'}</label>}
                {a.locked ? <p style={{ margin: 0 }}>{a.answer}</p> : <Editor a={a} id={id} value={value} onChange={(v) => { setValue(v); setTouched(true) }} error={err} />}
                <FieldError id={`${id}-e`} msg={err || (update.isError ? errorText(update.error) : null)} />
            </div>
            <div className="aa-row" style={{ marginTop: 8, gap: 8 }}>
                {!a.locked && <button type="button" className="aa-btn is-primary" onClick={save} disabled={!dirty || update.isPending}>{update.isPending ? 'Saving…' : 'Save'}</button>}
                {confirm ? (
                    <>
                        <button type="button" className="aa-btn" onClick={() => del.mutate(a.key)} disabled={del.isPending}>Yes, delete</button>
                        <button type="button" className="aa-btn" onClick={() => setConfirm(false)}>Keep</button>
                    </>
                ) : (
                    <button type="button" className="aa-btn" onClick={() => setConfirm(true)}>Delete</button>
                )}
            </div>
        </li>
    )
}

export default function SavedAnswersPage() {
    const q = useLearnedAnswers()
    const list = q.data?.answers || []
    return (
        <AALayout gate>
            <PageHeader section="autoapply" title="Saved answers" subtitle="Answers we reuse on new applications." back={{ to: '/autoapply/needs-you', label: 'Answers needed' }} />
            {q.isLoading ? <LoadingState label="Loading…" />
                : q.isError ? <ErrorState err={q.error} onRetry={() => q.refetch()} title="Could not load" />
                    : list.length === 0 ? <EmptyState icon="🗂️" title="Nothing saved yet" message="Answers you give on the Answers needed page show up here, unless you untick Remember." />
                        : <ul className="aa-stack" style={{ padding: 0, margin: 0, gap: 12 }}>{list.map((a) => <Row key={`${a.key}:${a.updated_at}`} a={a} />)}</ul>}
        </AALayout>
    )
}
