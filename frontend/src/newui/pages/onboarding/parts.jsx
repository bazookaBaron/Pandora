import { useRef } from 'react'
import { Icon } from '../../kit'
import { yearsText } from './answers'

/** One line that is on or off. */
export const Pick = ({ on = false, off = false, icon, onClick, children }) => (
    <button type="button" className="ob-pick" aria-pressed={icon ? undefined : on} disabled={off && !on} onClick={onClick}><i className={`ob-box ${icon ? 'is-plain' : ''}`} aria-hidden="true">{icon ? <Icon name={icon} /> : on && <Icon name="check" />}</i>{children}</button>
)
export function Tags({ list, label, onRemove, note }) {
    if (!list.length) return null
    return (
        <div className="ob-tags">
            <ul aria-label={label}>{list.map((t) => <li key={t}><button type="button" aria-label={`Remove ${t}`} onClick={() => onRemove(t)}><span>{t}</span><Icon name="x" /></button></li>)}</ul>
            {note && <p>{note}</p>}
        </div>
    )
}
export function Search({ inputRef, value, onChange, onEnter, onEmptyBackspace, ...rest }) {
    const own = useRef(null)
    const input = inputRef || own
    return (
        <div className="ob-search">
            <Icon name="search" />
            <input ref={input} type="text" inputMode="search" enterKeyHint="search" autoComplete="off" maxLength={60} value={value} {...rest} onChange={(e) => onChange(e.target.value)}
                onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return
                    if (e.key === 'Enter' && value.trim()) { e.preventDefault(); onEnter() } else if (e.key === 'Escape' && value) onChange('')
                    else if (e.key === 'Backspace' && !value && !e.repeat) onEmptyBackspace()
                }} />
            {value && <button type="button" aria-label="Clear" onClick={() => { onChange(''); input.current?.focus() }}><Icon name="x" /></button>}
        </div>
    )
}
/** A real file input behind a button. */
export function FileButton({ className, busy, onFile, children }) {
    const input = useRef(null)
    return (
        <>
            <button type="button" className={className} aria-disabled={busy || undefined} onClick={() => !busy && input.current.click()}>{children}</button>
            <input ref={input} type="file" hidden accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => { const f = e.target.files[0]; if (f) onFile(f); e.target.value = '' }} />
        </>
    )
}
const readWords = (r) => [r.role, r.years && yearsText(r.years).toLowerCase(), r.city].filter(Boolean).join(', ')
/** First step: the quick way round. */
export function ResumeLine({ resume, read, onResume }) {
    return (
        <div className="ob-line" aria-live="polite">
            <Icon name={read ? 'check' : 'file'} />
            {read ? <p><b>{read.file}</b><span>{readWords(read) || 'Saved. No job title or years could be read from it.'}</span></p>
                : <p><FileButton busy={resume.busy} onFile={onResume}>{resume.busy ? 'Reading your resume' : 'Fill in from your resume'}</FileButton>{resume.error ? <span className="is-bad">{resume.error}</span> : <span>PDF or DOCX, up to 5 MB</span>}</p>}
        </div>
    )
}
