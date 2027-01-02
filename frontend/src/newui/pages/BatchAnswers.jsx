// What we answered on the forms of one batch. Our guesses come first: those are worth a look.
import { Link, useParams } from 'react-router-dom'
import { splitChoices } from '../../../lib/autoapply/answerTypes.js'
import { useBatchAnswers, useSaveBatchAnswer } from '../../lib/useBatchAnswers'
import { Page, State } from '../kit'
import { count } from './jobs/format'
import AnswerRow from './autoapply/AnswerRow'
import { usedError } from './autoapply/check'
import { Failed, Head, Rows } from './autoapply/parts'
import './AutoApply.css'

const KIND = { multiselect: 'multiselect', select: 'select', number: 'number' }

function One({ q, save }) {
    const now = q.saved ?? q.answer
    const changed = q.saved != null && q.saved !== q.answer
    return (
        <AnswerRow label={q.label} shown={now} value={now} locked={q.control === 'locked'} check={(v) => usedError(q, v)}
            tag={changed ? <small className="au-ok">Changed</small> : q.jobs.length > 1 ? <small>Used on {count(q.jobs.length)}</small> : null}
            ask={{ kind: KIND[q.control] || 'text', options: q.options || [] }}
            onSave={(v) => save.mutateAsync({ key: q.key, answer: q.control === 'multiselect' ? splitChoices(v, q.options) : v })}>
            <p className="au-sub">{q.control === 'locked' ? 'We didn’t save this site’s list of options, so this answer can’t be changed.' : 'Used on your next applications. Ones already sent stay as they are.'}</p>
            {q.jobs.length > 0 && <dl className="au-used">{q.jobs.slice(0, 10).map((j) => <div key={j.task_id}><dt>{j.company || 'Job'}</dt><dd>{j.answer}</dd></div>)}</dl>}
        </AnswerRow>
    )
}

export default function BatchAnswers() {
    const { id } = useParams()
    const q = useBatchAnswers(id)
    const save = useSaveBatchAnswer(id, { meta: { inlineError: true, success: 'Saved. We will use it on your next applications.' } })
    const list = q.data?.questions
    const guess = (x) => x.source === 'guess' && x.saved == null
    const group = (title, rows, note) => rows.length > 0 && <section className="au-qas"><h2>{title} <span className="num">{rows.length}</span></h2>{note && <p className="au-sub">{note}</p>}<ul>{rows.map((x) => <One key={x.key} q={x} save={save} />)}</ul></section>
    return (
        <Page name="auto" title="Answers we used">
            <div className="au-w au-narrow">
                <Head title="Answers we used" back={`/autoapply/batches/${id}`} backText="Batch" />
                {!list ? q.error ? q.error.status === 404 && q.error.code !== 'not_enabled' ? <State title="Batch not found">It may belong to another account.<div><Link className="nui-btn" to="/autoapply">Open Auto Apply</Link></div></State>
                    : <Failed title="The answers did not load" error={q.error} onRetry={q.refetch} /> : <Rows n={6} />
                    : !list.length ? <State title="No answers yet">Questions show up here once we apply to jobs in this batch.</State>
                        : <>{group('Our guesses', list.filter(guess), 'Check these first. Changes apply to your next applications.')}{group(list.some(guess) ? 'Your answers' : 'Answers', list.filter((x) => !guess(x)))}</>}
            </div>
        </Page>
    )
}
