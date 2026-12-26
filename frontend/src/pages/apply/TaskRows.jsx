import { useState } from 'react'
import { rupees, reasonText } from '../autoapply/ui'
import { safeHref } from '../autoapply/InterviewCard'
import { useWallet } from '../../lib/useAutoApply'
import { Pill, Tile } from './kit'
import { ratePaise, sameRate } from './data'

const HIDDEN = new Set(['shortlisted', 'removed', 'queued', 'cancelled'])
export const whenOf = (t) => t.submitted_at || t.updated_at || t.created_at
export const tasksToShow = (tasks) => (tasks || []).filter((t) => !HIDDEN.has(t.status)).sort((a, b) => Date.parse(whenOf(b)) - Date.parse(whenOf(a)))

function outcome(t, price) {
    if (t.status === 'applied') return { label: 'Applied', tone: 'green', sub: t.not_charged ? 'Not charged' : price }
    if (t.status === 'needs_you') return { label: 'Needs you', tone: 'warm', sub: 'Not charged' }
    if (t.status === 'skipped' || t.status === 'failed') return { label: t.status === 'skipped' ? 'Skipped' : 'Did not go through', sub: 'Not charged' }
    return { label: 'In progress', tone: 'pop', sub: '' }
}

export function TaskRows({ tasks }) {
    const w = useWallet()
    const [open, setOpen] = useState(null)
    const price = w.data && sameRate({ wallet: w.data }) ? rupees(ratePaise({ wallet: w.data })) : ''
    return (
        <ul className="vr-list">
            {tasks.map((t) => {
                const o = outcome(t, price)
                const on = open === t.id
                const href = safeHref(t.apply_url)
                const why = ['skipped', 'failed'].includes(t.status) ? reasonText(t.reason_code) : null
                return (
                    <li key={t.id}>
                        <button type="button" className="vr-row" aria-expanded={on} onClick={() => setOpen(on ? null : t.id)}>
                            <Tile name={t.company} tone="quiet" />
                            <span className="vr-row-t"><strong>{t.title}</strong><small>{t.company}</small></span>
                            <span className="vr-row-e"><Pill tone={o.tone}>{o.label}</Pill>{o.sub}</span>
                        </button>
                        {on && (
                            <div className="vr-more">
                                {why && <p>{why}</p>}
                                {t.status === 'applied' && whenOf(t) && <p>Submitted {new Date(whenOf(t)).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}.</p>}
                                {t.confirmation_text && <p>The site said: {String(t.confirmation_text).slice(0, 200)}</p>}
                                {href && <a className="vr-link" href={href} target="_blank" rel="noopener noreferrer">Open the job page</a>}
                            </div>
                        )}
                    </li>
                )
            })}
        </ul>
    )
}
