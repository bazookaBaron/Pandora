// One batch. While it is open: four lanes, tickets move along them. Once it has ended: the result.
import { useLayoutEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { Sk } from '../../kit'
import { count, rupees } from '../jobs/format'
import { Fix, Sign, Ticket } from './bits'
import { canPause, canStop, doing, endOf, isActive, LANE, plain, priceOf, sizeOf, startedAt, toChoose, when, why } from './data'

const ROWS = 4 // Filling and Not sent: these many with their title, the rest as tickets
const MAX = 60

/** A ticket that changed lane slides to its new place. */
function useSlide(ref, tasks) {
    const was = useRef(new Map())
    useLayoutEffect(() => {
        const now = new Map()
        const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        for (const el of ref.current?.querySelectorAll('[data-row]') || []) {
            const r = el.getBoundingClientRect()
            const at = { lane: el.dataset.lane, x: r.left + window.scrollX, y: r.top + window.scrollY }
            now.set(el.dataset.row, at)
            const old = was.current.get(el.dataset.row)
            if (!calm && old && old.lane !== at.lane) el.firstElementChild.animate([{ transform: `translate(${old.x - at.x}px, ${old.y - at.y}px)` }, { transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' })
        }
        was.current = now
    }, [ref, tasks])
}

function Lane({ k, n, list, rows, open, onOpen, note }) {
    return (
        <div className={`au-lane au-l-${k}${n ? '' : ' au-none'}`}>
            <h3><Sign s={k} /><span>{LANE[k]}</span><b className="num">{n}</b></h3>
            {(list.length > 0 || note) && (
                <div className="au-marks">
                    {list.slice(0, MAX).map((t, i) => (
                        <div key={t.id} data-row={t.id} data-lane={k} className={i < rows ? 'au-row' : undefined}>
                            <Ticket t={t} on={open === t.id} onOpen={onOpen} />
                            {i < rows && <button type="button" className="au-rowt" tabIndex={-1} onClick={() => onOpen(t)}><b>{t.title}</b><small>{k === 'fill' ? doing(t) : why(t).short}</small></button>}
                        </div>
                    ))}
                    {(n > Math.min(list.length, MAX) || note) && <p className="au-sub">{[n > Math.min(list.length, MAX) && list.length ? `${n - Math.min(list.length, MAX)} more` : '', note].filter(Boolean).join(', ')}</p>}
                </div>
            )}
        </div>
    )
}

/** The same four lanes as an explanation, before the first batch. */
export const LanesPreview = ({ price }) => (
    <div className="au-board">
        {[['wait', 'Not started yet'], ['fill', 'Forms, accounts and emailed codes, all done for you'], ['sent', `The site took it, ${price} used`], ['not', `You see the reason and keep the ${price}`]].map(([k, t]) => (
            <div key={k} className={`au-lane au-l-${k}`}><h3><Sign s={k} /><span>{LANE[k]}</span></h3><div className="au-marks"><p className="au-sub">{t}</p></div></div>
        ))}
    </div>
)

function Result({ b, l, n, open, onOpen }) {
    const price = priceOf(b)
    const unused = Math.max(0, sizeOf(b) - n.sent)
    return (
        <div className="au-res">
            <div><h3><Sign s="sent" /><span>Sent</span><b className="num">{n.sent}</b></h3>
                <div className="au-marks">{l.sent.slice(0, MAX).map((t) => <Ticket key={t.id} t={t} on={open === t.id} onOpen={onOpen} />)}{n.sent > Math.min(MAX, l.sent.length) && <p className="au-sub">{n.sent - Math.min(MAX, l.sent.length)} more</p>}</div></div>
            <div><h3><Sign s="not" /><span>Not sent</span><b className="num">{n.not}</b></h3>
                {l.not.length > 0 && <ul>{l.not.slice(0, ROWS).map((t) => { const w = why(t); return <li key={t.id}><Ticket t={t} on={open === t.id} onOpen={onOpen} /><div><button type="button" className="au-rowt" tabIndex={-1} onClick={() => onOpen(t)}><b>{t.title}, {t.company}</b><small>{w.text}</small></button><Fix fix={w.fix} /></div></li> })}</ul>}
                {l.not.length > ROWS && <p className="au-sub au-rest">{l.not.length - ROWS} more in History</p>}</div>
            <dl className="au-sum">
                <div><dt>Planned</dt><dd>{count(sizeOf(b), 'application')}</dd></div>
                {unused > 0 && <div><dt>Not used</dt><dd>{price ? `${rupees(unused * price)} kept` : unused}</dd></div>}
                <div className="au-tot"><dt>Paid for {n.sent} sent</dt><dd>{price ? rupees(n.sent * price) : b.rate_paise == null ? count(Number(b.credits_used) || 0, 'credit') : 'See your wallet'}</dd></div>
            </dl>
        </div>
    )
}

export default function Board({ b, name, view, error, onRetry, open, onOpen, busy, onAction, children }) {
    const ref = useRef(null)
    useSlide(ref, view?.lanes)
    const on = isActive(b)
    const n = view?.n
    const state = view?.detail?.state || b.state || {}
    const live = view?.detail?.live
    // why nothing is being filled: the server's own sentence
    const reason = on ? (n && !n.fill && b.status !== 'waiting_funds' && b.status !== 'waiting_profile' ? plain(live?.message) : '') : plain(state.why)
    const again = b.retrigger && `/autoapply/buy?${new URLSearchParams({ size: String(b.retrigger.size), days: String(b.retrigger.window_days), from: b.id })}`
    const ended = b.closed_at || (view && !on ? [...view.lanes.sent, ...view.lanes.not].map(endOf).filter(Boolean).sort().at(-1) : null)
    const spare = n ? toChoose(b, n) : 0
    return (
        <section aria-labelledby="au-bh" ref={ref}>
            <div className="au-bar">
                <h2 id="au-bh"><span className="num">{n ? n.sent : Number(b.credits_used) || 0} of {sizeOf(b)}</span> sent</h2>
                <p className="au-sub">{name}, {on ? `started ${when(startedAt(b))}` : `${(state.label || 'Finished').toLowerCase()}${ended ? ` ${when(ended)}` : ''}`}</p>
                <span className="au-acts">
                    {canPause(b) && <button type="button" className="au-link" disabled={busy} onClick={() => onAction('pause')}>Pause</button>}
                    {b.status === 'paused' && <button type="button" className="au-link" disabled={busy} onClick={() => onAction('resume')}>Resume</button>}
                    {canStop(b) && <button type="button" className="au-link" disabled={busy} onClick={() => onAction('cancel')}>Stop</button>}
                    {state.can_restart && b.status !== 'waiting_profile' && <button type="button" className="au-link" disabled={busy} onClick={() => onAction('restart')}>{on ? 'Search again' : 'Restart'}</button>}
                    {again && !on && <Link className="au-link" to={again}>Start a new one with the {b.retrigger.remaining} left</Link>}
                    <Link className="au-link" to={`/autoapply/batches/${b.id}`}>Details</Link>
                </span>
            </div>
            {children}
            {reason && <p className="au-sub au-reason">{reason}</p>}
            {view ? on ? (
                <div className="au-board">
                    <Lane k="wait" n={n.wait} list={view.lanes.wait} rows={0} open={open} onOpen={onOpen} note={spare ? `${spare} still to be chosen` : ''} />
                    <Lane k="fill" n={n.fill} list={view.lanes.fill} rows={ROWS} open={open} onOpen={onOpen} />
                    <Lane k="sent" n={n.sent} list={view.lanes.sent} rows={0} open={open} onOpen={onOpen} />
                    <Lane k="not" n={n.not} list={view.lanes.not} rows={ROWS} open={open} onOpen={onOpen} />
                </div>
            ) : <Result b={b} l={view.lanes} n={n} open={open} onOpen={onOpen} />
                : error ? <p className="au-zero" role="alert">This batch did not load. <button type="button" className="au-link" onClick={() => onRetry()}>Try again</button></p>
                    : <div className="au-board" aria-busy="true">{[1, 2, 3, 4].map((i) => <div key={i} className="au-lane"><Sk w="60%" h={16} /></div>)}</div>}
        </section>
    )
}
