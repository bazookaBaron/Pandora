import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../../lib/apiClient'
import { errorText } from '../../kit'
import { rupees } from '../jobs/format'
import './TopUp.css'

/** A code for wallet credit or a plan. */
export default function Coupon() {
    const qc = useQueryClient()
    const [v, setV] = useState('')
    const [s, setS] = useState({})
    const code = v.toUpperCase().trim()
    async function use(e) {
        e.preventDefault()
        if (!code || s.busy) return
        setS({ busy: true })
        try {
            const d = await apiFetch('/api/payments/coupon', { json: { code } })
            setS({ ok: d?.credited_paise ? `${rupees(d.credited_paise)} added to your wallet.` : 'Code applied.' })
            setV('')
            void qc.invalidateQueries()
        } catch (x) { setS({ err: x?.body?.message || errorText(x) }) }
    }
    return (
        <details className="au-code"><summary>I have a code</summary>
            <form onSubmit={use}><input aria-label="Code" value={v} maxLength={40} autoComplete="off" autoCapitalize="characters" aria-invalid={!!s.err} onChange={(e) => { setV(e.target.value); setS({}) }} /><button className="nui-btn is-line" disabled={!code || s.busy}>{s.busy ? 'Checking' : 'Use it'}</button></form>
            {(s.ok || s.err) && <p className={s.err ? 'au-bad' : 'au-rule'} role={s.err ? 'alert' : 'status'}>{s.ok || s.err}</p>}
        </details>
    )
}
