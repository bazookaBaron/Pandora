// Questions from job forms that are not in the profile. One form; what is filled is saved, the rest can wait.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { mergeAnswers } from '../../lib/needsYouForm'
import { useNeedsYouForm, useSaveNeedsYouForm } from '../../lib/useAutoApply'
import { Page, State } from '../kit'
import { count } from './jobs/format'
import Ask from './autoapply/Ask'
import { fieldError } from './autoapply/check'
import { Failed, Head, Notice, Rows } from './autoapply/parts'
import { fixFor, missingText } from './autoapply/setupLinks'
import './AutoApply.css'

const filledIn = (v) => String(v ?? '').trim() !== ''

function Question({ f, value, tried, onChange }) {
    const id = `ny-${f.id}`
    const err = tried || filledIn(value) ? fieldError(f, value) : null
    const jobs = f.job_count || f.jobs?.length || f.count || 1
    const names = (f.jobs || []).slice(0, 2).map((j) => [j.title, j.company].filter(Boolean).join(' at ')).filter(Boolean)
    const more = jobs - names.length
    const choice = f.options?.length > 0 && ['yesno', 'radio', 'multiselect'].includes(f.type)
    const L = choice ? 'p' : 'label'
    return (
        <div className="au-q" data-q={f.id}>
            <L className="au-ql" id={`${id}-l`} htmlFor={choice ? undefined : id}>{f.label}{f.required && <i>needed</i>}</L>
            <div>
                <Ask id={id} kind={f.type} options={f.options} allowOther={f.allow_other} min={f.min} max={f.max} maxLength={f.max_length} value={value ?? ''} invalid={!!err} describedBy={`${id}-h`} onChange={onChange} />
                {err && <p className="au-bad" role="alert">{err}</p>}
                {(f.help || f.note) && <p className="au-sub">{[f.help, f.note].filter(Boolean).join(' ')}</p>}
            </div>
            <p className="au-sub au-from" id={`${id}-h`}>{names.length ? `${names.join('; ')}${more > 0 ? ` and ${more} more` : ''}` : `For ${count(jobs)}`}</p>
        </div>
    )
}

export default function NeedsYou() {
    const q = useNeedsYouForm()
    const save = useSaveNeedsYouForm()
    const fields = useMemo(() => q.data?.fields || [], [q.data])
    const missing = q.data?.profile?.missing
    const [answers, setAnswers] = useState({})
    const [tried, setTried] = useState(false)
    const [saved, setSaved] = useState(false)
    // the server can send other questions while the person types: keep what is typed
    const key = JSON.stringify(fields.map((f) => f.id))
    useEffect(() => { setAnswers((a) => mergeAnswers(a, fields)); setTried(false) }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
    const filled = fields.filter((f) => filledIn(answers[f.id]))
    const open = fields.filter((f) => f.required && !filledIn(answers[f.id])).length
    function submit(e) {
        e.preventDefault()
        if (save.isPending || !filled.length) return
        setTried(true)
        const bad = filled.find((f) => fieldError(f, answers[f.id]))
        if (bad) {
            const el = e.currentTarget.querySelector(`[data-q="${CSS.escape(String(bad.id))}"]`)
            el?.scrollIntoView({ block: 'center' })
            return el?.querySelector('input,select,textarea')?.focus({ preventScroll: true })
        }
        save.mutate({ answers: Object.fromEntries(filled.map((f) => [f.id, String(answers[f.id]).trim()])), remember: true }, { onSuccess: () => setSaved(true) })
    }
    const wrong = tried && filled.some((f) => fieldError(f, answers[f.id]))
    const names = missingText(missing)
    return (
        <Page name="auto" title="Questions for you">
            <div className="au-w au-narrow">
                <Head title={fields.length ? `${count(fields.length, 'question')} for you` : 'Questions for you'}><Link className="au-link" to="/autoapply/answers">Saved answers</Link></Head>
                {!q.data ? q.error ? <Failed title="The questions did not load" error={q.error} onRetry={q.refetch} /> : <Rows n={3} h={72} />
                    : <>
                        {names.length > 0 && <Notice text={`A batch waits for your profile: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}.`}><Link className="au-btn" to={fixFor(missing)}>Finish your profile</Link></Notice>}
                        {!fields.length ? <State title={saved ? 'Saved. We will use these next time.' : 'No questions for you'}>When a job form asks something we don’t know, it shows up here.<div><Link className="nui-btn is-line" to="/autoapply">Back to Auto Apply</Link></div></State> : (
                            <form className="au-qs" noValidate onSubmit={submit}>
                                <p className="au-sub">Answer once. We use it for these jobs and your next applications.</p>
                                {fields.map((f) => <Question key={f.id} f={f} value={answers[f.id]} tried={tried} onChange={(v) => setAnswers((a) => ({ ...a, [f.id]: v }))} />)}
                                <div className="au-foot">
                                    <p role="status">{wrong ? 'Fix the marked answers first.' : `${filled.length} of ${fields.length} answered. ${open ? 'Without the needed ones we try those jobs again later.' : 'Blank ones can wait.'}`}</p>
                                    <button className="au-btn au-pri" disabled={save.isPending || !filled.length}>{save.isPending ? 'Saving' : 'Save and retry'}</button>
                                </div>
                            </form>
                        )}
                    </>}
            </div>
        </Page>
    )
}
