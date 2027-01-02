// "Add money": an amount, one Razorpay payment, then the server checks the order (POST /wallet/topup/verify; the webhook is the safety net).
// Money is in the wallet only after that check. Render it only while open, and next to another Layer, never inside one.
import { useState } from 'react'
import { useAuth } from '../../../contexts/AuthContext'
import { openRazorpayOrder } from '../../../lib/razorpay'
import { track, TRACK } from '../../../lib/track'
import { useTopupOrder, useVerifyTopup, useWallet } from '../../../lib/useAutoApply'
import { errorText, Sheet } from '../../kit'
import { rupees } from '../jobs/format'
import { amounts, typed } from './amounts'
import Coupon from './Coupon'
import './TopUp.css'

const DOING = { order: 'Opening the payment', paying: 'Payment is open', verifying: 'Checking the payment' }

export default function TopUp({ onClose, shortfallPaise = 0, onPaid }) {
    const { user } = useAuth()
    const wallet = useWallet().data
    const cfg = amounts(wallet, shortfallPaise)
    const [picked, setPicked] = useState(null) // paise | 'other'
    const [text, setText] = useState('')
    const [stage, setStage] = useState('') // '' | order | paying | verifying
    const [err, setErr] = useState('')
    const order = useTopupOrder()
    const verify = useVerifyTopup()
    const other = picked === 'other'
    const own = typed(text, cfg)
    const amount = other ? own.paise : picked ?? cfg.presets[0]
    const ok = amount >= cfg.min && amount <= cfg.max

    async function pay() {
        setErr('')
        if (!ok || stage) return
        const sum = Math.round(amount / 100)
        setStage('order')
        track(TRACK.PAY_START, { pack: 'wallet', amount: sum })
        let paid
        try {
            const o = await order.mutateAsync(amount)
            setStage('paying')
            try {
                paid = await openRazorpayOrder({ keyId: o.key_id, orderId: o.order_id, amount: o.amount, currency: o.currency || 'INR', description: 'Auto Apply wallet top-up', user })
            } catch (e) {
                setStage('')
                if (e?.code !== 'dismissed') setErr(e?.message || 'The payment did not go through.')
                return
            }
        } catch (e) {
            setStage('')
            setErr(errorText(e))
            return
        }
        setStage('verifying')
        try {
            await verify.mutateAsync({ razorpay_order_id: paid.razorpay_order_id, razorpay_payment_id: paid.razorpay_payment_id, razorpay_signature: paid.razorpay_signature })
            track(TRACK.PAY_SUCCESS, { pack: 'wallet', amount: sum })
            onPaid?.()
            onClose()
        } catch (e) {
            setStage('')
            setErr(`We could not confirm the payment yet (${errorText(e)}). If you were charged, the money appears in your wallet shortly.`)
        }
    }

    return (
        <Sheet title="Add money" className="au-top" onClose={() => { if (!stage) onClose() }}
            footer={<button type="button" className="nui-btn au-pay" disabled={!!stage || !ok} aria-busy={!!stage || undefined} onClick={pay}>{DOING[stage] || (ok ? `Pay ${rupees(amount)}` : 'Pay')}</button>}>
            <fieldset className="au-sums" disabled={!!stage}>
                <legend className="vh">Amount</legend>
                {cfg.presets.map((p) => <label key={p}><input type="radio" name="au-sum" checked={!other && amount === p} onChange={() => setPicked(p)} /><span className="num">{rupees(p)}</span></label>)}
                <label><input type="radio" name="au-sum" checked={other} onChange={() => setPicked('other')} /><span>Other</span></label>
            </fieldset>
            {other && (
                <label className="au-own"><span>Amount in rupees</span>
                    <input type="number" inputMode="decimal" autoFocus min={Math.ceil(cfg.min / 100)} max={Math.floor(cfg.max / 100)} step={1} placeholder={`${cfg.min / 100} or more`} value={text} disabled={!!stage}
                        onChange={(e) => setText(e.target.value.slice(0, 8))} aria-invalid={!!own.error} aria-describedby={own.error ? 'au-own-err' : undefined} />
                </label>
            )}
            {other && own.error && <p id="au-own-err" className="au-bad" role="alert">{own.error}</p>}
            {err && <p className="au-bad" role="alert">{err}</p>}
            <p className="au-rule">Minimum {rupees(cfg.min)}. Money is only used after we submit an application.</p>
            {!stage && <Coupon />}
        </Sheet>
    )
}
