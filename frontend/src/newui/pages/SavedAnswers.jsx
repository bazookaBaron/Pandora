// Answers the person gave to questions of job forms, used again on the next forms.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useDeleteLearnedAnswer, useLearnedAnswers, useUpdateLearnedAnswer } from '../../lib/useAutoApply'
import { splitChoices } from '../../../lib/autoapply/answerTypes.js'
import { Icon, Page, State } from '../kit'
import AnswerRow from './autoapply/AnswerRow'
import { savedError } from './autoapply/check'
import { Failed, Head, Rows } from './autoapply/parts'
import './AutoApply.css'

const shownOf = (a) => {
    const on = a.options?.length ? splitChoices(a.answer, a.options) : null
    return on?.length ? on.map((v) => a.options.find((o) => String(o.value) === v)?.label ?? v).join(', ') : a.answer
}

export default function SavedAnswers() {
    const q = useLearnedAnswers()
    const update = useUpdateLearnedAnswer({ meta: { inlineError: true, success: 'Saved.' } })
    const del = useDeleteLearnedAnswer({ meta: { success: 'Deleted.' } })
    const [find, setFind] = useState('')
    const list = q.data?.answers
    const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const hits = (list || []).filter((a) => { const t = `${a.label} ${shownOf(a)}`.toLowerCase(); return words.every((w) => t.includes(w)) })
    return (
        <Page name="auto" title="Saved answers">
            <div className="au-w au-narrow">
                <Head title="Saved answers">{list?.length > 8 && <label className="au-find"><Icon name="search" /><span className="vh">Search your answers</span><input type="search" placeholder="Search" value={find} onChange={(e) => setFind(e.target.value)} /></label>}</Head>
                {!list ? q.error ? <Failed title="Your answers did not load" error={q.error} onRetry={q.refetch} /> : <Rows n={6} />
                    : !list.length ? <State title="Nothing saved yet">When a job form asks something new and you answer it, the answer is kept here. The common questions are in your <Link to="/profile">profile</Link>.</State>
                        : <ul className="au-qal">{hits.map((a) => (
                            <AnswerRow key={`${a.key}:${a.updated_at}`} label={a.label || 'Saved question'} shown={shownOf(a)} value={a.answer} locked={a.locked} check={(v) => savedError(a, v)}
                                ask={{ kind: a.kind, options: a.options || [], min: a.min, max: a.max }}
                                onSave={(v) => update.mutateAsync({ key: a.key, answer: v })} onDelete={() => del.mutateAsync(a.key)} />
                        ))}{!hits.length && <li className="au-zero">No answer matches.</li>}</ul>}
            </div>
        </Page>
    )
}
