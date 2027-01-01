// Small drawings of this page: the state sign, a ticket, the purse.
import { useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import { initials, LANE } from './data'

// a different shape for every state, so colour is never the only cue
const SHAPE = {
    wait: <circle cx="8" cy="8" r="5.5" className="o" />,
    fill: <><circle cx="8" cy="8" r="5.5" className="o" /><path d="M8 2.5a5.5 5.5 0 010 11z" className="s" /></>,
    todo: <><path d="M8 .8L15.2 8 8 15.2.8 8z" className="s" /><path d="M8 4.7v4M8 11.2v.1" className="c" /></>,
    sent: <><circle cx="8" cy="8" r="7" className="s" /><path d="M4.8 8.3l2.2 2.2 4.2-4.7" className="c" /></>,
    not: <><rect x="1.5" y="1.5" width="13" height="13" rx="2" className="o" /><path d="M5.3 5.3l5.4 5.4M10.7 5.3l-5.4 5.4" className="o" /></>,
}
export const Sign = ({ s }) => <svg className={`au-g au-s-${s}`} viewBox="0 0 16 16" aria-hidden="true">{SHAPE[s]}</svg>

export const Purse = () => <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h15v12H4zM4 7l11-3v3M15 13h4" /></svg>

/** One application as a small ticket. */
export const Ticket = ({ t, on, onOpen }) => (
    <button type="button" className={`au-t au-t-${t.lane}${on ? ' au-on' : ''}`} title={`${t.title}, ${t.company}`} aria-label={`${t.title} at ${t.company}, ${LANE[t.lane]}`} onClick={() => onOpen(t)}>
        <span>{initials(t.company)}</span>
    </button>
)

/** What the person can do about one that was not sent. */
export function Fix({ fix }) {
    if (!fix) return null
    return fix.to ? <Link className="au-link" to={fix.to}>{fix.label}</Link> : <a className="au-link" href={fix.href} target="_blank" rel="noopener noreferrer">{fix.label}</a>
}

export function useMedia(query) {
    return useSyncExternalStore((f) => { const m = window.matchMedia(query); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, () => window.matchMedia(query).matches)
}
