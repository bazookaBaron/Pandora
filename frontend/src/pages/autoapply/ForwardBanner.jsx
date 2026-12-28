import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { StatusBanner } from '../../components/ui'
import { errorText } from '../../lib/errorText'
import { aaKeys, useAutoApplyMe, useEmailForward, useRequestForward } from '../../lib/useAutoApply'

const INLINE = { meta: { inlineError: true } }

/** One line until the user has confirmed the email that company mail is forwarded to (see apply/ForwardCard.jsx). */
export default function ForwardBanner() {
    const qc = useQueryClient()
    const me = useAutoApplyMe()
    const live = useEmailForward()
    const send = useRequestForward(INLINE)
    const first = me.data?.email?.forward
    const f = first?.status === 'pending' ? live.data || first : first
    const done = f?.status === 'verified'
    useEffect(() => { if (done && first?.status === 'pending') void qc.invalidateQueries({ queryKey: aaKeys.me }) }, [done, first?.status, qc])
    if (!me.data?.onboarding_done || !f || f.status === 'off' || done) return null
    const pending = f.status === 'pending'
    const text = send.isError ? errorText(send.error)
        : pending ? `Tap the link in the Cloudflare email sent to ${f.address}. Company replies reach you there after that.`
            : `Get company replies at ${f.address}. Tap one link to confirm it.`
    return <StatusBanner tone="action" text={text} action={{ label: send.isPending ? 'Sending…' : pending ? 'Send again' : 'Send link', onClick: () => send.mutate(), disabled: send.isPending }} />
}
