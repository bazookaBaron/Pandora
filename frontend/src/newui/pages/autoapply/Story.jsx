// The story of one application: what is known, when it happened, and the proof. Beside the page from 1100px, else from below.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { fetchTaskProof } from '../../../lib/useAutoApply'
import { errorText, Icon, Layer } from '../../kit'
import { rupees } from '../jobs/format'
import { Fix, Sign } from './bits'
import { day, doing, priceOf, startedAt, time, when, why } from './data'

function events(t, b) {
    const out = [{ at: startedAt(b), text: 'Batch started' }]
    if (t.lane === 'sent') out.push({ at: t.submitted_at || t.updated_at, text: 'Sent', k: 'ok' })
    if (t.confirmation_mail) out.push({ at: t.confirmation_mail.received_at, text: 'Confirmation mail arrived', k: 'ok' })
    if (t.lane === 'not') out.push({ at: t.updated_at, text: 'Not sent', k: 'x' })
    if (t.lane === 'fill') out.push({ at: t.updated_at, text: doing(t), k: 'now' }, { text: 'Sent', k: 'next' })
    if (t.lane === 'wait') out.push({ text: t.status === 'needs_you' ? 'Checking' : 'Waiting its turn', k: 'now' }, { text: 'Sent', k: 'next' })
    return out
}

function Proof({ t, b }) {
    const [state, setState] = useState(null) // null | 'busy' | Error
    // the tab opens in the click itself, otherwise the browser blocks it
    const show = async () => {
        const w = window.open('', '_blank')
        setState('busy')
        try {
            const { url } = await fetchTaskProof(b.id, t.id)
            if (w) { w.opener = null; w.location.href = url } else window.location.href = url
            setState(null)
        } catch (e) { w?.close(); setState(e) }
    }
    return (
        <>
            {t.has_proof && <button type="button" className="au-btn" disabled={state === 'busy'} onClick={show}><Icon name="file" />{state === 'busy' ? 'Opening' : 'Open the screenshot'}</button>}
            {state instanceof Error && <p className="au-sub" role="alert">{errorText(state)}</p>}
        </>
    )
}

export default function Story({ t, b, name, side, onClose }) {
    const price = priceOf(b)
    const w = t.lane === 'not' ? why(t) : null
    const Row = (k, v) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
    return (
        <Layer label="Story of this application" className={`au-pass${side ? ' au-side' : ''}`} scrim={!side} onClose={onClose}>
            <div className="au-pass-in">
                <div className="au-stub">
                    <button type="button" className="au-x" data-close="" aria-label="Close"><Icon name="x" /></button>
                    <p className="au-co">{t.company}</p><h2>{t.title}</h2>
                    <dl>{t.city && Row('City', t.city)}{t.via && Row('Through', t.via)}{Row('Batch', name.replace(/^Batch (of )?/, ''))}</dl>
                </div>
                <div className="au-mid">
                    <ol className="au-tl">{events(t, b).map((e, i) => <li key={i} className={`au-e-${e.k || 'd'}`}><i /><time className="num">{e.at ? <>{/^T/.test(day(e.at)) ? '' : <small>{day(e.at)}</small>}{time(e.at)}</> : e.k === 'now' ? 'now' : ''}</time><span>{e.text}</span></li>)}</ol>
                </div>
                <div className="au-proof">
                    {t.lane === 'sent' && <>
                        <p><Sign s="sent" /><b>Sent {t.submitted_at ? when(t.submitted_at) : ''}</b></p>
                        {t.confirmation_text && <p className="au-said"><small>The site said</small>{t.confirmation_text}</p>}
                        <dl>{price != null && Row(t.not_charged ? 'Charged' : 'Used from wallet', t.not_charged ? rupees(0) : rupees(price))}</dl>
                        <div className="au-opts">
                            <Proof t={t} b={b} />
                            {t.confirmation_mail && <Link className="au-btn" to={`/autoapply/inbox?mail=${encodeURIComponent(t.confirmation_mail.id)}`}><Icon name="mail" />Confirmation mail</Link>}
                        </div>
                        <p className="au-more"><Link className="au-link" to={`/autoapply/batches/${b.id}/answers`}>See the answers we gave</Link></p>
                    </>}
                    {w && <><p><Sign s="not" /><b>Not sent, not charged</b></p><p className="au-why">{w.text}</p><Fix fix={w.fix} /></>}
                    {t.lane === 'fill' && <><p><Sign s="fill" /><b>{doing(t)}</b></p><p className="au-sub">{price != null ? `${rupees(price)} is set aside. It is used only if this is sent.` : 'It counts only if this is sent.'}</p></>}
                    {t.lane === 'wait' && <><p><Sign s="wait" /><b>{t.status === 'needs_you' ? t.reason_code === 'verify_submission' ? 'We pressed send and are checking that the site got it' : 'Waiting for an answer from you' : 'Waiting its turn'}</b></p>{t.status === 'needs_you' && t.reason_code !== 'verify_submission' ? <Link className="au-link" to="/autoapply/needs-you">Answer</Link> : <p className="au-sub">Nothing is charged yet.</p>}</>}
                    {t.url && w?.fix?.href !== t.url && <p className="au-more"><a className="au-link" href={t.url} target="_blank" rel="noopener noreferrer">Open the job</a></p>}
                </div>
            </div>
        </Layer>
    )
}
