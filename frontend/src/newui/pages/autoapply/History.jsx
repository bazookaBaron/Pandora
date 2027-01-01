// Everything that was sent or not sent, newest first. Batches are read a few at a time.
import { useState } from 'react'
import { Icon, Sk } from '../../kit'
import { Sign } from './bits'
import { byDay, endOf, LANE, search, time } from './data'

const STEP = 12
export default function History({ list, loading, failed, onRetry, more, onMore, open, onOpen }) {
    const [f, setF] = useState({ q: '', state: '', company: '' })
    const [show, setShow] = useState(STEP)
    const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setShow(STEP) }
    const companies = [...new Set(list.map((t) => t.company).filter(Boolean))].sort((a, b) => a.localeCompare(b))
    const hits = search(list, f)
    const rows = hits.slice(0, show)
    const sent = new Map(byDay(hits).map((g) => [g.day, g.list.filter((t) => t.lane === 'sent').length]))
    const filtered = f.q || f.state || f.company
    return (
        <section aria-labelledby="au-lh">
            <div className="au-bar au-lbar">
                <h2 id="au-lh">History</h2>
                <label className="au-find"><Icon name="search" /><span className="vh">Search job, company or city</span><input type="search" placeholder="Search job, company or city" value={f.q} onChange={set('q')} /></label>
                <label><span className="vh">State</span><select value={f.state} onChange={set('state')}><option value="">All states</option><option value="sent">Sent</option><option value="not">Not sent</option></select></label>
                <label><span className="vh">Company</span><select value={f.company} onChange={set('company')}><option value="">All companies</option>{companies.map((c) => <option key={c}>{c}</option>)}</select></label>
            </div>
            {byDay(rows).map((g) => (
                <div key={g.day} className="au-day">
                    <h3>{g.day}<small className="num">{sent.get(g.day)} sent</small></h3>
                    <ul>{g.list.map((t) => (
                        <li key={t.id} className={`au-li${open === t.id ? ' au-on' : ''}`}>
                            <button type="button" className="au-open" onClick={() => onOpen(t)}>
                                <time className="num">{endOf(t) ? time(endOf(t)) : ''}</time>
                                <span className="au-n"><b>{t.title}</b><small>{t.company}{t.city ? `, ${t.city}` : ''}</small></span>
                                <span className="au-st"><Sign s={t.lane} />{LANE[t.lane]}</span>
                                <span className="au-out">{t.lane === 'not' ? 'Not charged' : t.confirmation_mail ? 'Confirmed by mail' : ''}</span>
                            </button>
                        </li>
                    ))}</ul>
                </div>
            ))}
            {loading && <div className="au-zero" aria-busy="true"><Sk w="70%" /><Sk w="50%" style={{ marginTop: 14 }} /></div>}
            {failed && <p className="au-zero" role="alert">Some of the history did not load. <button type="button" className="au-link" onClick={() => onRetry()}>Try again</button></p>}
            {!rows.length && !loading && !failed && <p className="au-zero">{filtered ? <>No application matches. <button type="button" className="au-link" onClick={() => setF({ q: '', state: '', company: '' })}>Clear search and filters</button></> : 'Nothing has been sent yet.'}</p>}
            {(hits.length > show || more) && !loading && <button type="button" className="au-btn au-more" onClick={() => { if (hits.length <= show) onMore(); setShow(show + 25) }}>{hits.length > show ? `Show ${Math.min(25, hits.length - show)} more` : 'Look in older batches'}</button>}
        </section>
    )
}
