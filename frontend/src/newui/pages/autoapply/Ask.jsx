// The field for one question of a job form, by its kind. The value is always text; several choices are joined with a comma.
import { useState } from 'react'
import { splitChoices } from '../../../../lib/autoapply/answerTypes.js'

const INPUT = {
    date: { type: 'date', min: '1940-01-01', max: '2100-12-31' },
    email: { type: 'email', inputMode: 'email', autoComplete: 'email', maxLength: 254, placeholder: 'you@example.com' },
    tel: { type: 'tel', inputMode: 'tel', autoComplete: 'tel', maxLength: 20, placeholder: '+91 98765 43210' },
    url: { type: 'url', inputMode: 'url', maxLength: 300, placeholder: 'https://' },
}
const OTHER = 'Other'

export default function Ask({ id, kind, options = [], value = '', onChange, allowOther, min, max, maxLength, invalid, describedBy, autoFocus }) {
    const opts = options.map((o) => (typeof o === 'object' ? o : { value: o, label: o }))
    const known = opts.some((o) => String(o.value) === String(value))
    const [forced, setForced] = useState(false)
    const a11y = { 'aria-invalid': invalid || undefined, 'aria-describedby': describedBy }
    const common = { id, value, autoFocus, ...a11y, onChange: (e) => onChange(e.target.value) }
    if (opts.length && kind === 'multiselect') {
        const on = splitChoices(value, opts) || []
        return <div className="au-picks" role="group" aria-labelledby={`${id}-l`} {...a11y}>{opts.map((o) => <label key={o.value}><input type="checkbox" checked={on.includes(String(o.value))} onChange={(e) => onChange((e.target.checked ? [...on, String(o.value)] : on.filter((x) => x !== String(o.value))).join(','))} /><span>{o.label}</span></label>)}</div>
    }
    if (opts.length && (kind === 'yesno' || kind === 'radio')) return <div className="au-picks" role="radiogroup" aria-labelledby={`${id}-l`} {...a11y}>{opts.map((o) => <label key={o.value}><input type="radio" name={id} checked={String(value) === String(o.value)} onChange={() => onChange(o.value)} /><span>{o.label}</span></label>)}</div>
    if (opts.length && kind === 'select') {
        const other = allowOther && (forced || (!!value && !known) || value === OTHER)
        const typed = value === OTHER || known ? '' : value
        return (
            <>
                <select {...common} value={other ? '\u0000' : known ? value : ''} onChange={(e) => { const o = e.target.value === '\u0000'; setForced(o); onChange(o ? OTHER : e.target.value) }}>
                    <option value="">Choose</option>
                    {opts.filter((o) => !allowOther || o.value !== OTHER).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    {allowOther && <option value={'\u0000'}>Other</option>}
                </select>
                {other && <input aria-label="Your own answer" placeholder="Type it here" maxLength={60} autoComplete="off" value={typed} {...a11y} onChange={(e) => onChange(e.target.value || OTHER)} />}
            </>
        )
    }
    if (kind === 'textarea') return <textarea {...common} rows={4} maxLength={maxLength || 2000} />
    if (kind === 'number') return <input {...common} type="number" inputMode="decimal" step="any" min={min ?? 0} max={max ?? undefined} />
    return <input {...common} {...(INPUT[kind] || { maxLength: maxLength || 500 })} />
}
