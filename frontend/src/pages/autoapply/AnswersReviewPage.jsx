import { useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { EmptyState, ErrorState, LoadingState, errorText } from '../../components/shared/states'
import { PageHeader, Row, Sheet } from '../../components/ui'
import { useBatchAnswers, useSaveBatchAnswer } from '../../lib/useBatchAnswers'
import { splitChoices } from '../../../lib/autoapply/answerTypes.js'
import { OptionChecks } from './inputs'
import { AALayout, num } from './ui'

// "Your answers": one row per question the bot answered in this batch (once, however many jobs asked it) with the
// answer it used. Tap a row to change it, picking from that site's own options (a number or text box only when the
// site asked for typed text). The choice is saved as your answer and used on later applications; one already sent
// cannot be changed.

function AnswerSheet({ batchId, q, onClose }) {
    const save = useSaveBatchAnswer(batchId, { meta: { inlineError: true, success: 'Saved. We will use it on your next applications.' } })
    const current = q ? (q.saved ?? q.answer) : ''
    const [value, setValue] = useState(q?.control === 'multiselect' ? (splitChoices(current, q.options) || []) : current)
    if (!q) return null
    const id = `ans-${q.key}`
    const multi = q.control === 'multiselect'
    const locked = q.control === 'locked'
    const v = multi ? value.join(',') : String(value ?? '').trim()
    const valid = multi ? value.length > 0 : locked ? false : q.control === 'select' ? q.options.includes(v) : q.control === 'number' ? v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0 : v.length > 0 && v.length <= 500
    const dirty = v !== String(current ?? '')
    const submit = () => save.mutate({ key: q.key, answer: multi ? value : v }, { onSuccess: onClose })
    return (
        <Sheet open={!!q} onClose={onClose} title={q.label} description={`Asked on ${num(q.jobs.length)} job${q.jobs.length === 1 ? '' : 's'}`}
            footer={locked ? undefined : <button type="button" className="aa-btn is-primary" style={{ width: '100%' }} disabled={!valid || !dirty || save.isPending} onClick={submit}>{save.isPending ? 'Saving…' : 'Save'}</button>}>
            <div className="aa-stack" style={{ gap: 12 }}>
                <div className="aa-field">
                    {multi || locked ? <span className="field-label" id={`${id}-l`}>Your answer</span> : <label className="field-label" htmlFor={id}>Your answer</label>}
                    {multi ? (
                        <OptionChecks id={id} labelledBy={`${id}-l`} options={q.options} value={value} onChange={setValue} />
                    ) : locked ? (
                        <p style={{ margin: 0 }}>{current}</p>
                    ) : q.control === 'select' ? (
                        <select id={id} className="input-field provider-select" value={q.options.includes(value) ? value : ''} onChange={(e) => setValue(e.target.value)}>
                            {!q.options.includes(value) && <option value="">Choose…</option>}
                            {q.options.map((o) => <option key={o} value={o}>{o}</option>)}
                        </select>
                    ) : q.control === 'number' ? (
                        <input id={id} type="number" inputMode="decimal" min={0} step="any" className="input-field" value={value} onChange={(e) => setValue(e.target.value)} />
                    ) : (
                        <input id={id} className="input-field" maxLength={500} value={value} onChange={(e) => setValue(e.target.value)} />
                    )}
                    {save.isError && <p className="buy-err" role="alert">{errorText(save.error)}</p>}
                </div>
                <p className="aa-muted" style={{ margin: 0 }}>{locked ? 'We didn\'t save this site\'s list of options, so this answer can\'t be changed.' : 'Used on your next applications. Ones already sent stay as they are.'}</p>
                {q.jobs.length > 0 && (
                    <dl className="aa-dl">
                        {q.jobs.slice(0, 10).map((j) => (
                            <div key={j.task_id}><dt>{j.company || 'Job'}</dt><dd>{j.answer}</dd></div>
                        ))}
                    </dl>
                )}
            </div>
        </Sheet>
    )
}

export default function AnswersReviewPage() {
    const { id } = useParams()
    const batchPath = useLocation().state?.from === 'apply' ? `/apply/batch/${id}` : `/autoapply/batches/${id}`
    const q = useBatchAnswers(id)
    const [open, setOpen] = useState(null)
    const list = q.data?.questions || []
    return (
        <AALayout gate>
            <PageHeader section="autoapply" title="Your answers" subtitle="What we answered on your applications."
                back={{ to: batchPath, label: 'Batch' }} />
            {q.isLoading ? <LoadingState label="Loading answers…" />
                : q.isError ? <ErrorState err={q.error} onRetry={() => q.refetch()} title={q.error?.status === 404 ? 'Batch not found' : 'Could not load answers'} />
                    : list.length === 0 ? (
                        <EmptyState title="No answers yet" message="Questions show up here once we apply to jobs in this batch."
                            action={<Link to={batchPath} className="aa-btn">Back to batch</Link>} />
                    ) : (
                        <>
                            <p className="aa-muted aa-gap" style={{ marginTop: 0 }}>Check our guesses first. Changes apply to your next applications.</p>
                            <ul className="sys-rows" aria-label="Questions and the answers we used" style={{ padding: 0, margin: 0 }}>
                                {list.map((a) => {
                                    const shown = a.saved ?? a.answer
                                    return (
                                        <li key={a.key}>
                                            <Row title={a.label} sub={shown} meta={a.saved != null && a.saved !== a.answer ? 'Changed' : a.source === 'guess' && a.saved == null ? 'Our guess' : a.jobs.length > 1 ? `${num(a.jobs.length)} jobs` : undefined}
                                                metaTone={a.saved != null && a.saved !== a.answer ? 'success' : a.source === 'guess' && a.saved == null ? 'warn' : undefined}
                                                onClick={() => setOpen(a)} aria-label={`${a.label}: ${shown}. Change`} />
                                        </li>
                                    )
                                })}
                            </ul>
                        </>
                    )}
            {open && <AnswerSheet key={open.key} batchId={id} q={open} onClose={() => setOpen(null)} />}
        </AALayout>
    )
}
