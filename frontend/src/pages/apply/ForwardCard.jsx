import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { errorText } from '../../lib/errorText'
import { aaKeys, useAutoApplyMe, useEmailForward, useRequestForward } from '../../lib/useAutoApply'
import { Btn, Card, Err, Pill } from './kit'

const INLINE = { meta: { inlineError: true } }

/**
 * Company mail that reaches the address we sign in with is forwarded to the user's own email once they tap the link
 * Cloudflare mails them. Shown until that is done; `always` keeps the finished state visible (Profile).
 */
export default function ForwardCard({ always = false }) {
    const qc = useQueryClient()
    const me = useAutoApplyMe()
    const live = useEmailForward()
    const send = useRequestForward(INLINE)
    const [sent, setSent] = useState(false)
    const first = me.data?.email?.forward
    const f = first?.status === 'pending' ? live.data || first : first
    const verified = f?.status === 'verified'
    // tapped the link just now: /me still says pending
    useEffect(() => { if (verified && first?.status === 'pending') void qc.invalidateQueries({ queryKey: aaKeys.me }) }, [verified, first?.status, qc])
    if (!me.data?.onboarding_done || !f || f.status === 'off' || (verified && !always)) return null
    const go = () => { setSent(false); send.mutate(undefined, { onSuccess: () => setSent(true) }) }
    if (verified) return <Card title="Company emails" action={<Pill tone="green">On</Pill>}><p className="vr-sub">Forwarded to {f.address}.</p></Card>
    const pending = f.status === 'pending'
    return (
        <Card tone="warm" title={pending ? 'Confirm your email' : 'Get company emails in your own inbox'}>
            <p className="vr-sub">{pending
                ? <>Open the email from Cloudflare at <strong>{f.address}</strong> and tap the link. Then replies and interview invites reach you there. Check spam if you do not see it.</>
                : <>We send you one link at <strong>{f.address}</strong>. Tap it once, and replies and interview invites reach you there.</>}</p>
            <Err>{send.isError ? errorText(send.error) : null}</Err>
            {sent && pending && <p className="vr-small" role="status">Sent. It can take a minute.</p>}
            <Btn auto line={pending} onClick={go} busy={send.isPending}>{pending ? 'Send the link again' : 'Send me the link'}</Btn>
        </Card>
    )
}
