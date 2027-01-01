import { useEffect, useId, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { CURRENT_TITLE_OPTIONS, EXPERIENCE_YEARS } from '../../../lib/autoapply/setupOptions.js'
import './firstrun.css'
import { lockScroll, unlockScroll } from '../../lib/scrollLock'

const STEPS = ['About you', 'Done']
// the same dropdowns as Auto Apply setup: whole years 0-30+, roles from the list
const YOE_OPTIONS = EXPERIENCE_YEARS
// same limits as the DB CHECK constraints (sql/59_aa_inputs.sql)
function textErr(v, label) {
    const t = v.trim()
    if (!t) return ''
    if (/[<>]/.test(t)) return 'Remove < and > characters.'
    if (t.length < 2) return `The ${label} needs at least 2 characters.`
    if (!/[\p{L}\p{N}]/u.test(t)) return `Enter a real ${label}.`
    return ''
}
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])'

/**
 * Post-signup quick setup: 2 steps on one small centered card. It cannot be skipped or
 * closed; the answers themselves are optional. Profile fields go to `profiles` via upsert (allowed columns only).
 * onFinish(): called when done.
 */
export default function QuickSetup({ uid, onFinish }) {
    const [step, setStep] = useState(0)
    const [position, setPosition] = useState('')
    const [yoe, setYoe] = useState('')
    const [company, setCompany] = useState('')
    const [saving, setSaving] = useState(false)
    const [saveErr, setSaveErr] = useState('')
    const cardRef = useRef(null)
    const headRef = useRef(null)
    const titleId = useId()

    useEffect(() => {
        const opener = document.activeElement
        lockScroll()
        return () => {
            unlockScroll()
            try { opener?.focus?.() } catch { /* gone */ }
        }
    }, [])
    useEffect(() => { headRef.current?.focus() }, [step])

    function onKeyDown(e) {
        if (e.key !== 'Tab' || !cardRef.current) return
        const items = [...cardRef.current.querySelectorAll(FOCUSABLE)]
        if (!items.length) return
        const first = items[0]
        const last = items[items.length - 1]
        const a = document.activeElement
        if (e.shiftKey && (a === first || a === headRef.current)) { e.preventDefault(); last.focus() }
        else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus() }
    }

    async function saveProfile() {
        const pos = position.trim().slice(0, 120)
        const co = company.trim().slice(0, 120)
        const y = YOE_OPTIONS.some((o) => o.value === yoe) ? Number(yoe) : null
        if (!pos && !co && (y == null || !Number.isFinite(y))) return
        setSaving(true)
        setSaveErr('')
        try {
            // Never overwrite existing values (e.g. profile filled on another browser):
            // only write fields that are currently empty/null.
            const { data: cur, error: readErr } = await supabase
                .from('profiles').select('id, position, company, years_of_experience').eq('id', uid).maybeSingle()
            if (readErr) throw readErr
            const empty = (v) => v == null || String(v).trim() === ''
            const row = { id: uid }
            if (pos && (!cur || empty(cur.position))) row.position = pos
            if (co && (!cur || empty(cur.company))) row.company = co
            if (y != null && Number.isFinite(y) && (!cur || cur.years_of_experience == null)) row.years_of_experience = y
            if (Object.keys(row).length === 1 && cur) return // nothing new to write
            const { error } = await supabase.from('profiles').upsert(row, { onConflict: 'id' })
            if (error) throw error
        } catch {
            setSaveErr('Could not save right now. You can add this later in Profile.')
        } finally {
            setSaving(false)
        }
    }

    const posErr = position && !CURRENT_TITLE_OPTIONS.some((o) => o.value === position) ? 'Pick a role from the list.' : ''
    const coErr = textErr(company, 'company')
    const yoeErr = yoe !== '' && !YOE_OPTIONS.some((o) => o.value === yoe) ? 'Pick from the list.' : ''
    const [tried, setTried] = useState(false)

    async function next() {
        if (step === 0) {
            setTried(true)
            if (posErr || coErr || yoeErr) return   // inline errors show
            await saveProfile()
        } // never blocks: a failure only shows a hint
        setStep(1)
    }

    return (
        <div className="fr-backdrop" onKeyDown={onKeyDown}>
            <div ref={cardRef} className="fr-card" role="dialog" aria-modal="true" aria-labelledby={titleId}>
                <ol className="fr-steps" aria-label="Setup progress">
                    {STEPS.map((s, i) => (
                        <li key={s} className={'fr-step' + (i < step ? ' is-done' : '') + (i === step ? ' is-now' : '')} aria-current={i === step ? 'step' : undefined}>
                            <span className="fr-dot">{i < step ? '✓' : i + 1}</span>
                            <span className="fr-step-label">{s}</span>
                        </li>
                    ))}
                </ol>

                {step === 0 && (
                    <div className="fr-body">
                        <h2 id={titleId} ref={headRef} tabIndex={-1} className="fr-title">Tell us a little about you</h2>
                        <p className="fr-sub">Helps with job matches. All optional.</p>
                        <label className="fr-field">
                            <span>Current role</span>
                            <select className="fr-input" value={position} aria-invalid={!!(tried && posErr)} onChange={(e) => setPosition(e.target.value)}>
                                <option value="">Choose…</option>
                                {CURRENT_TITLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                            </select>
                            {tried && posErr && <em className="fr-err" role="alert">{posErr}</em>}
                        </label>
                        <div className="fr-row">
                            <label className="fr-field">
                                <span>Years of experience</span>
                                <select className="fr-input" value={yoe} aria-invalid={!!(tried && yoeErr)} onChange={(e) => setYoe(e.target.value)}>
                                    <option value="">Choose…</option>
                                    {YOE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                                </select>
                                {tried && yoeErr && <em className="fr-err" role="alert">{yoeErr}</em>}
                            </label>
                            <label className="fr-field">
                                <span>Company</span>
                                <input className="fr-input" value={company} maxLength={120} placeholder="Where you work"
                                    aria-invalid={!!(tried && coErr)} onChange={(e) => setCompany(e.target.value)} autoComplete="organization" />
                                {tried && coErr && <em className="fr-err" role="alert">{coErr}</em>}
                            </label>
                        </div>
                        {saveErr && <p className="fr-err" role="status">{saveErr}</p>}
                    </div>
                )}

                {step === 1 && (
                    <div className="fr-body">
                        <h2 id={titleId} ref={headRef} tabIndex={-1} className="fr-title">You are all set</h2>
                        <p className="fr-sub">Use the tabs to move around.</p>
                    </div>
                )}

                <div className="fr-actions">
                    {step < 1 ? (
                        <>
                            <div className="fr-actions-r" style={{ marginLeft: 'auto' }}>
                                <button type="button" className="fr-btn is-primary" onClick={next} disabled={saving}>
                                    {saving ? 'Saving…' : 'Continue'}
                                </button>
                            </div>
                        </>
                    ) : (
                        <button type="button" className="fr-btn is-primary" style={{ marginLeft: 'auto' }} onClick={() => onFinish()}>Done</button>
                    )}
                </div>
            </div>
        </div>
    )
}
