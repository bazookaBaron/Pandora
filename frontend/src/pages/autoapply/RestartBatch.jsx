import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { ErrorState, errorText } from '../../components/shared/states'
import { useBatchAction } from '../../lib/useAutoApply'
import { num } from './ui'

// What a batch that stopped (or is stuck waiting) looks like to its owner: a plain state label, the credits left,
// why it stopped (closed_reason in friendly words, from the server's `state`) and a Restart button.
// The server decides what can restart (finished_partial / waiting_supply / waiting_profile / expired with credits left).

export function RestartButton({ batch, className = 'aa-btn is-primary' }) {
    const action = useBatchAction({ meta: { inlineError: true, success: 'Batch restarted. We are finding jobs again.' } })
    const [err, setErr] = useState(null)
    if (!batch?.state?.can_restart) return null
    return (
        <>
            <button type="button" className={className} disabled={action.isPending}
                onClick={() => { setErr(null); action.mutate({ id: batch.id, action: 'restart' }, { onError: setErr }) }}>
                <RotateCcw size={14} aria-hidden="true" style={{ marginRight: 6, verticalAlign: '-2px' }} />
                {action.isPending ? 'Restarting…' : 'Restart'}
            </button>
            {err && <ErrorState compact message={errorText(err)} />}
        </>
    )
}

/** "Stopped early · 12 left. Nothing moved for 2 days, so we stopped it."  + Restart. Null when there is nothing to say. */
export function BatchStateLine({ batch }) {
    const s = batch?.state
    if (!s || !(s.can_restart || s.why)) return null
    return (
        <div className="aa-stack" style={{ gap: 8 }} aria-label="Why this batch stopped">
            <p className="aa-pack-msg" style={{ margin: 0 }}>
                <strong>{s.label}</strong>
                {s.credits_left > 0 && <> · {num(s.credits_left)} application{s.credits_left === 1 ? '' : 's'} left</>}
                {s.why && <>. {s.why}</>}
            </p>
            {s.can_restart && <div className="aa-row"><RestartButton batch={batch} /></div>}
        </div>
    )
}
