import { useState } from 'react'
import { errorText } from '../../lib/errorText'
import { EVENTS, track } from '../../lib/analytics'
import { useNeedsYou, useResolveNeedsYou, useSaveNeedsYouForm } from '../../lib/useAutoApply'
import { Control, fieldError } from '../autoapply/NeedsYouPage'
import { Btn, Err, Heading, RadioRows, plural } from './kit'

const QUIET = { meta: { inlineError: true, success: null } }
const same = (a, b) => a.company === b.company && a.title === b.title

/** One question from a job form. Saving retries the applications that waited for it. */
export default function NeedsCard({ field, onDone, inline = false }) {
    const [value, setValue] = useState(() => field.value ?? (field.suggestion != null ? String(field.suggestion) : ''))
    const [remember, setRemember] = useState(true)
    const [err, setErr] = useState(null)
    const save = useSaveNeedsYouForm(QUIET)
    const resolve = useResolveNeedsYou(QUIET)
    const open = useNeedsYou()
    const jobs = field.jobs || []
    const n = Math.max(jobs.length, Number(field.job_count) || 0)
    const busy = save.isPending || resolve.isPending
    const opts = field.options || []
    const asRows = opts.length > 0 && opts.length <= 8 && !field.allow_other && ['select', 'radio', 'yesno'].includes(field.type)
    const items = (open.data?.items || []).filter((i) => i.task && jobs.some((j) => same(j, i.task)))

    async function submit() {
        const bad = String(value).trim() ? fieldError(field, value) : 'Answer the question first.'
        setErr(bad)
        if (bad) return
        try {
            await save.mutateAsync({ answers: { [field.id]: value }, remember })
            track(EVENTS.NEEDS_YOU_SAVED, { remember, jobs: n })
            onDone?.('saved')
        } catch (e) { setErr(e?.body?.error?.fields?.[field.id] || errorText(e)) }
    }
    async function skip() {
        setErr(null)
        try {
            for (const i of items) await resolve.mutateAsync({ id: i.id, action: 'dismiss' })
            onDone?.('skipped')
        } catch (e) { setErr(errorText(e)) }
    }
    const change = (v) => { setValue(v); setErr(null) }
    const H = inline ? 'h2' : Heading
    return (
        <>
            <div className="vr-head">
                {jobs[0] && <p className="vr-small">{jobs[0].title} at {jobs[0].company}{n > 1 ? ` and ${plural(n - 1, 'more job')}` : ''}</p>}
                <H {...(inline ? {} : { focusKey: field.id })}><span id={`ny-f-${field.id}-l`}>{field.label}</span></H>
                {(field.help || field.note) && <p className="vr-small" id={`ny-f-${field.id}-h`}>{field.help || field.note}</p>}
            </div>
            {asRows
                ? <RadioRows name={field.id} legend={field.label} options={opts} value={value} onChange={change} error={err} />
                : <div className="vr-field"><label className="sys-sr" htmlFor={`ny-f-${field.id}`}>{field.label}</label><Control field={field} value={value} onChange={change} error={err} /><Err id={`ny-f-${field.id}-e`}>{err}</Err></div>}
            <label className="vr-check">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                <span>Use this answer next time<small>We will not ask again for other jobs</small></span>
            </label>
            <div className="vr-acts">
                <Btn onClick={submit} busy={save.isPending} disabled={busy}>Save and apply</Btn>
                {items.length > 0 && <button type="button" className="vr-link is-quiet" onClick={skip} disabled={busy}>{n > 1 ? `Skip these ${n} jobs` : 'Skip this job'}</button>}
            </div>
        </>
    )
}
