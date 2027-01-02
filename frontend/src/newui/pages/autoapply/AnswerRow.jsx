// One question and its answer on one line. Edit opens the right field in its place.
import { useId, useRef, useState } from 'react'
import { errorText } from '../../kit'
import Ask from './Ask'

/** ask: props of <Ask>; check(value) -> message or null; onSave(value) -> promise; onDelete -> promise, when it can be deleted. */
export default function AnswerRow({ label, shown, tag, locked, ask, value, check, onSave, onDelete, children }) {
    const id = useId()
    const btn = useRef(null)
    const [v, setV] = useState(null) // null = not being edited
    const [sure, setSure] = useState(false)
    const [s, setS] = useState({}) // { busy, tried, err }
    const bad = s.tried && v !== null ? check(v) : null
    const close = () => { setV(null); setS({}); setSure(false); setTimeout(() => btn.current?.focus()) }
    async function save(e) {
        e.preventDefault()
        if (s.busy) return
        if (check(v)) return setS({ tried: true })
        if (String(v).trim() === String(value ?? '').trim()) return close()
        setS({ busy: true })
        try { await onSave(String(v).trim()); close() } catch (x) { setS({ err: errorText(x) }) }
    }
    async function drop() {
        setS({ busy: true })
        try { await onDelete() } catch { setS({}) } // the app says why it failed
    }
    if (v === null) return (
        <li className="au-qa">
            <p id={`${id}-l`}>{label}</p>
            <div><b>{shown}</b>{tag}</div>
            <button ref={btn} type="button" className="au-link" aria-describedby={`${id}-l`} onClick={() => setV(String(value ?? ''))}>{locked ? 'View' : 'Edit'}</button>
        </li>
    )
    return (
        <li className="au-qa is-on">
            <form onSubmit={save} noValidate onKeyDown={(e) => { if (e.key === 'Escape' && !s.busy) { e.stopPropagation(); close() } }}>
                <label id={`${id}-l`} htmlFor={id}>{label}</label>
                {locked ? <b>{shown}</b> : <Ask id={id} {...ask} value={v} onChange={(x) => { setV(x); if (s.err) setS({ tried: s.tried }) }} invalid={!!bad} describedBy={bad || s.err ? `${id}-e` : undefined} autoFocus />}
                {(bad || s.err) && <p className="au-bad" id={`${id}-e`} role="alert">{bad || s.err}</p>}
                {children}
                <div className="au-opts">
                    {!locked && <button className="au-btn au-pri" disabled={s.busy}>{s.busy ? 'Saving' : 'Save'}</button>}
                    <button type="button" className="au-btn" disabled={s.busy} onClick={close}>{locked ? 'Close' : 'Cancel'}</button>
                    {onDelete && (sure ? <button type="button" className="au-btn au-del" disabled={s.busy} onClick={drop}>Yes, delete it</button> : <button type="button" className="au-btn au-del" disabled={s.busy} onClick={() => setSure(true)}>Delete</button>)}
                </div>
            </form>
        </li>
    )
}
