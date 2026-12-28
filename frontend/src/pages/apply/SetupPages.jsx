import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { EMAIL_RE, SCHEMA_BY_KEY, checkAnswer } from '../../../lib/autoapply/setupOptions.js'
import { checkFieldAnswer } from '../../../lib/autoapply/fieldQuestions.js'
import { useAuth } from '../../contexts/AuthContext'
import { EVENTS, track } from '../../lib/analytics'
import { errorText } from '../../lib/errorText'
import { fieldErrors, useFieldQuestions, useSaveFieldQuestions } from '../../lib/allRoles'
import { useAnswers, useAutoApplyMe, useRequestForward, useSaveAnswers, useSaveProfile } from '../../lib/useAutoApply'
import { AnswerInput, profileJson, seedAnswers } from '../autoapply/SetupPage'
import { setupLinkFor } from '../autoapply/ui'
import { Btn, Err, Failed, Heading, Segmented, Skeleton } from './kit'
import { SETUP_GROUPS, firstOpenGroup, linkForMissing, mustAnswer, questionsOf, startAnswers, unasked, withAnswer } from './setupGroups'
import { FlowPage } from './Shell'

const INLINE = { meta: { inlineError: true, success: null } }
const CONSENT = 'I agree that Vloombox submits job applications on my behalf using my profile, resume and answers, and creates accounts on company career sites where needed. I can pause anytime.'
const focusFirst = () => requestAnimationFrame(() => document.querySelector('.vr [aria-invalid="true"]')?.focus())

// ── field questions: licences, shifts, tools … (PLAN-contracts.md section 5) ──
function FieldInput({ q, value, onChange, onBlur, error }) {
    const id = `fq-${q.key}`
    if (q.options) return <Segmented name={id} legend={q.label} options={q.options} value={value || ''} onChange={onChange} error={error} />
    const by = [q.help && `${id}-h`, error && `${id}-e`].filter(Boolean).join(' ') || undefined
    return (
        <div className="vr-field">
            <label className="vr-label" htmlFor={id}>{q.label}</label>
            <input id={id} className="vr-input" value={value || ''} maxLength={q.max || 200} inputMode={q.inputMode} placeholder={q.placeholder} autoComplete="off" aria-invalid={!!error} aria-describedby={by} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} />
            {q.help && <p className="vr-small" id={`${id}-h`}>{q.help}</p>}
            <Err id={`${id}-e`}>{error}</Err>
        </div>
    )
}

function useFieldForm() {
    const q = useFieldQuestions()
    const save = useSaveFieldQuestions()
    const [draft, setDraft] = useState({})
    const [errors, setErrors] = useState({})
    const values = { ...(q.data?.answers || {}), ...draft }
    const shown = (q.data?.questions || []).filter((x) => !x.showWith || String(values[x.showWith] || '').trim())
    const check = (x) => { const r = checkFieldAnswer(x, values[x.key] || ''); setErrors((e) => ({ ...e, [x.key]: r.ok ? undefined : r.message })); return r }
    async function submit() {
        const out = {}
        let ok = true
        for (const x of q.data?.questions || []) {
            if (!shown.includes(x)) { if (q.data.answers?.[x.key]) out[x.key] = null; continue }
            const r = check(x)
            if (!r.ok) { ok = false; continue }
            if ((r.value || '') !== (q.data.answers?.[x.key] || '')) out[x.key] = r.value || null
        }
        if (!ok) { focusFirst(); return false }
        if (!Object.keys(out).length) return true
        try { await save.mutateAsync(out); setDraft({}); return true } catch (e) { const f = fieldErrors(e); setErrors(f); if (!Object.keys(f).length) throw e; focusFirst(); return false }
    }
    const ui = q.isError && !q.data ? <Failed err={q.error} onRetry={q.refetch} /> : !q.data ? <Skeleton rows={4} />
        : shown.map((x) => <FieldInput key={x.key} q={x} value={values[x.key]} error={errors[x.key]} onChange={(v) => { setDraft((d) => ({ ...d, [x.key]: v })); setErrors((e) => ({ ...e, [x.key]: undefined })) }} onBlur={() => check(x)} />)
    return { ui, submit, busy: save.isPending, loading: !q.data && !q.isError, count: q.data?.questions?.length }
}

export function QuestionsPage() {
    const navigate = useNavigate()
    const f = useFieldForm()
    const [err, setErr] = useState(null)
    async function go() {
        setErr(null)
        try { if (await f.submit()) { track(EVENTS.APPLY_SETUP_STEP, { step: 'field' }); navigate(-1) } } catch (e) { setErr(errorText(e)) }
    }
    return (
        <FlowPage wide back="/apply/me" foot={f.count !== 0 && <><Err>{err}</Err><Btn onClick={go} busy={f.busy} disabled={f.loading}>Save</Btn></>}>
            <div className="vr-head"><Heading focusKey="q">Questions for your roles</Heading><p className="vr-sub">All optional. The more you fill in, the better your applications match what the job asks.</p></div>
            {f.count === 0 ? <p className="vr-sub">Your roles have no extra questions.</p> : <div className="vr-form is-two">{f.ui}</div>}
        </FlowPage>
    )
}

// ── common questions, one group per screen ──
export function SetupPage() {
    const me = useAutoApplyMe()
    const answers = useAnswers()
    const err = (me.isError && !me.data && me) || (answers.isError && !answers.data && answers)
    if (err) return <FlowPage><Failed err={err.error} onRetry={err.refetch} /></FlowPage>
    if (!me.data || !answers.data) return <FlowPage><Skeleton rows={6} /></FlowPage>
    return <Setup me={me.data} saved={answers.data.answers || {}} />
}

function Setup({ me, saved }) {
    const [params] = useSearchParams()
    const seeded = useMemo(() => seedAnswers(saved, profileJson(me), [...SCHEMA_BY_KEY.values()], me.prefs || {}, { applyCountry: me.apply_country, profileCountry: me.profile_country }), []) // eslint-disable-line react-hooks/exhaustive-deps
    const [values, setValues] = useState(() => startAnswers(seeded, saved))
    const [start] = useState(() => firstOpenGroup(saved, { done: me.onboarding_done }))
    const id = SETUP_GROUPS.some((g) => g.id === params.get('step')) ? params.get('step') : start
    const i = SETUP_GROUPS.findIndex((g) => g.id === id)
    const next = SETUP_GROUPS[i + 1]
    // opened from the profile: one screen, saved, and back
    const edit = params.get('edit') === '1' && id !== 'finish'
    const props = edit ? { group: SETUP_GROUPS[i], edit, back: '/apply/me' } : { group: SETUP_GROUPS[i], n: i + 1, next: next && `/apply/setup?step=${next.id}`, back: i ? `/apply/setup?step=${SETUP_GROUPS[i - 1].id}` : '/apply' }
    return id === 'finish' ? <Finish me={me} {...props} /> : <Group key={id} values={values} setValues={setValues} saved={saved} {...props} />
}

function Group({ group, n, next, back, edit, values, setValues, saved }) {
    const navigate = useNavigate()
    const save = useSaveAnswers({ ...INLINE, part: true })
    const extra = useFieldForm()
    const [errors, setErrors] = useState({})
    const [note, setNote] = useState(null)
    const qs = questionsOf(group, values)
    const need = qs.filter((q) => mustAnswer(q, values))
    // a question that another one opens stays right under it, not in the other list
    const top = need.filter((q) => !q.showIf)
    const opt = qs.filter((q) => !top.includes(q))
    const checkOne = (q, vals = values) => { const r = checkAnswer(q, vals[q.key], { answers: vals }); return !r.ok ? r.message : !r.value && need.includes(q) ? q.requiredMsg || 'Required.' : undefined }
    const set = (k, v) => { setValues((s) => withAnswer(s, k, v)); setErrors((e) => ({ ...e, [k]: undefined })) }

    async function go() {
        setNote(null)
        const found = Object.fromEntries(qs.map((q) => [q.key, checkOne(q)]).filter(([, m]) => m))
        // an optional answer that is wrong stops here too: saving it empty would lose it without a word
        if (Object.keys(found).length) { setErrors(found); focusFirst(); return }
        const out = {}
        for (const k of group.keys) {
            const q = SCHEMA_BY_KEY.get(k)
            const v = qs.includes(q) ? checkAnswer(q, values[k], { answers: values }).value : unasked(k, values)
            if (v) out[k] = v
            else if (saved[k]) out[k] = null
        }
        if (group.field) out['facts.has_linkedin'] = out['fields.linkedin'] ? 'yes' : 'no'
        try {
            if (group.field && !(await extra.submit())) return
            if (Object.keys(out).length) await save.mutateAsync(out)
            track(EVENTS.APPLY_SETUP_STEP, { step: group.id })
            if (edit) navigate('/apply/me', { replace: true })
            else navigate(next)
        } catch (e) {
            const f = fieldErrors(e)
            setErrors(f)
            const other = Object.entries(f).filter(([k]) => !group.keys.includes(k))
            setNote(Object.keys(f).length ? other.map(([k, m]) => `${SCHEMA_BY_KEY.get(k)?.label || k}: ${m}`).join(' ') || null : errorText(e))
            focusFirst()
        }
    }
    const input = (q) => <AnswerInput key={q.key} q={q.key === 'facts.date_of_birth' ? { ...q, required: true, help: 'Some job forms do not go through without it.' } : need.includes(q) ? { ...q, required: true, requiredIf: undefined } : q.key === 'fields.linkedin' ? { ...q, required: false, requiredIf: undefined, label: 'LinkedIn profile URL', help: 'Many job forms require it. Leave it empty if you do not have one.' } : q} value={values[q.key]} values={values} error={errors[q.key]}
        onChange={(v) => set(q.key, v)} onBlur={() => setValues((cur) => { const m = cur[q.key] ? checkOne(q, cur) : undefined; setErrors((e) => ({ ...e, [q.key]: m })); return cur })} />
    return (
        <FlowPage wide back={back} n={n} of={edit ? undefined : SETUP_GROUPS.length} foot={<><Err>{note}</Err><Btn onClick={go} busy={save.isPending || extra.busy}>{edit ? 'Save' : 'Continue'}</Btn></>}>
            <div className="vr-head"><Heading focusKey={group.id}>{group.title}</Heading>{(group.sub || n === 1) && <p className="vr-sub">{group.sub || 'Job forms ask these every time. You answer once.'}</p>}</div>
            {top.length > 0 && <div className="vr-form is-two">{top.map(input)}</div>}
            {opt.length > 0 && <div className="vr-form is-two">{!group.field && top.length > 0 && <h2 className="is-wide">Optional</h2>}{opt.map(input)}</div>}
            {group.field && <><div className="vr-form is-two">{extra.ui}</div><p className="vr-small">Everything on this page is optional. The more you fill in, the better your applications match what the job asks.</p></>}
        </FlowPage>
    )
}

function Finish({ me, back, n }) {
    const { user } = useAuth()
    const navigate = useNavigate()
    const save = useSaveProfile(INLINE)
    const fresh = useAutoApplyMe()
    const forward = useRequestForward(INLINE)
    const [email, setEmail] = useState(me.email?.contact_email || user?.email || '')
    const [mail, setMail] = useState(me.alert_prefs?.email !== false)
    const [ok, setOk] = useState(!!me.consent_at)
    const [err, setErr] = useState({})
    const missing = (fresh.data?.readiness?.missing || []).filter((m) => !['consent', 'onboarding', 'email'].includes(m.key))
    async function go() {
        const e = {}
        if (!EMAIL_RE.test(email.trim())) e.email = 'Enter a valid email address.'
        if (!ok) e.ok = 'Tick this box so we can apply for you.'
        setErr(e)
        if (Object.keys(e).length) { focusFirst(); return }
        try {
            await save.mutateAsync({ email_mode: 'inbox', contact_email: email.trim(), alert_prefs: { email: mail }, consent: true, onboarding_done: true })
            const d = await fresh.refetch()
            // Cloudflare mails the link now; the card on the home screen says what to do and can send it again
            if (d.data?.email?.forward?.status === 'none') await forward.mutateAsync().catch(() => {})
            track(EVENTS.APPLY_SETUP_STEP, { step: 'finish' })
            if (d.data?.readiness?.ok) navigate('/apply/new', { replace: true })
        } catch (x) { setErr({ form: errorText(x) }) }
    }
    const linkFor = (m) => linkForMissing(m.key) || setupLinkFor([m])
    return (
        <FlowPage back={back} n={n} of={SETUP_GROUPS.length} foot={<><Err>{err.form}</Err><Btn onClick={go} busy={save.isPending || fresh.isFetching || forward.isPending} disabled={missing.length > 0}>Continue</Btn></>}>
            <Heading focusKey="finish">{missing.length > 0 ? 'Almost ready' : 'Ready to apply'}</Heading>
            {missing.length > 0 && (
                <section className="vr-sec"><h2>Still missing</h2><ul className="vr-list">{missing.map((m) => <li key={m.key} className="vr-row"><span className="vr-row-t">{m.label}</span><Btn auto line to={linkFor(m)} aria-label={`Add ${m.label}`}>Add</Btn></li>)}</ul></section>
            )}
            <div className="vr-field"><label className="vr-label" htmlFor="c-email">Your email</label>
                <p className="vr-small" id="c-email-h">We put it on your applications, so companies write to you directly.</p>
                <input id="c-email" className="vr-input" type="email" inputMode="email" autoComplete="email" value={email} aria-invalid={!!err.email} aria-describedby={err.email ? 'c-email-e' : 'c-email-h'} onChange={(e) => { setEmail(e.target.value); setErr({}) }} /><Err id="c-email-e">{err.email}</Err>
                <label className="vr-check"><input type="checkbox" checked={mail} onChange={(e) => setMail(e.target.checked)} /><span>Email me about my applications</span></label></div>
            <div className="vr-field"><label className="vr-check"><input type="checkbox" checked={ok} aria-invalid={!!err.ok} aria-describedby={err.ok ? 'c-ok-e' : undefined} onChange={(e) => { setOk(e.target.checked); setErr({}) }} /><span>{CONSENT}</span></label><Err id="c-ok-e">{err.ok}</Err></div>
        </FlowPage>
    )
}
