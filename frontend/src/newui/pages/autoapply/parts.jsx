// Pieces that several Auto Apply pages share.
import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { aaKeys, useEmailForward, useRequestForward } from '../../../lib/useAutoApply'
import { usePush } from '../../../lib/usePush'
import { errorText, Icon, Sheet, Sk, State } from '../../kit'
import { count } from '../jobs/format'
import { Sign } from './bits'
import './more.css'

const INLINE = { meta: { inlineError: true } }

export const Notice = ({ text, children }) => <p className="au-fix" role="status"><Sign s="todo" /><span>{text}</span>{children}</p>

/** Title row of a page under Auto Apply. */
export const Head = ({ title, back = '/autoapply', backText = 'Auto Apply', children }) => (
    <header className="au-head au-sub-head"><div><Link className="au-back" to={back}><Icon name="left" />{backText}</Link><h1 tabIndex={-1}>{title}</h1></div>{children}</header>
)
export const Rows = ({ n = 4, h = 44 }) => <div className="au-load" aria-busy="true">{Array.from({ length: n }, (_, i) => <Sk key={i} h={h} />)}</div>

/** A request that failed. Auto Apply switched off is not an error. */
export const Failed = ({ title, error, onRetry }) => (error?.code === 'not_enabled'
    ? <State title="Auto Apply is not open yet">You can still look for jobs and apply yourself.<div><Link className="nui-btn" to="/jobs">Open jobs</Link></div></State>
    : <State title={title} error={error} onRetry={onRetry} />)

/** Company replies to the person's own address: one line until it is confirmed. */
export function Forward({ me }) {
    const qc = useQueryClient()
    const live = useEmailForward()
    const send = useRequestForward(INLINE)
    const first = me.email?.forward
    const f = first?.status === 'pending' ? live.data || first : first
    const done = f?.status === 'verified'
    useEffect(() => { if (done && first?.status === 'pending') void qc.invalidateQueries({ queryKey: aaKeys.me }) }, [done, first?.status, qc])
    if (!me.onboarding_done || !f || f.status === 'off' || done) return null
    const pending = f.status === 'pending'
    return (
        <p className="au-mail"><Icon name="mail" /><span>{send.isError ? errorText(send.error) : pending ? `Tap the link in the Cloudflare email sent to ${f.address}. Company replies reach you there after that.` : `Get company replies at ${f.address} too. Tap one link to confirm it.`}{' '}
            <button type="button" className="au-link" disabled={send.isPending} onClick={() => send.mutate()}>{send.isPending ? 'Sending' : pending ? 'Send again' : 'Send the link'}</button></span></p>
    )
}

/** Alerts on this device for tests, interviews and offers. Not shown where they cannot work. hideOn: only the offer to turn them on. */
export function Alerts({ as: As = 'li', hideOn }) {
    const { status, error, toggle } = usePush()
    if (status === 'unsupported' || status === 'unavailable' || (hideOn && status === 'on')) return null
    return <As><button type="button" role="switch" aria-checked={status === 'on'} className="au-switch" disabled={status === 'denied'} onClick={toggle}>{status === 'denied' ? 'Alerts are blocked in your browser' : 'Alerts on this device'}<i aria-hidden="true" /></button>{error && <small role="alert">{errorText(error)}</small>}</As>
}

/** Stopping a batch for good: asked once. */
export const StopSheet = ({ name, left, onStop, onClose }) => (
    <Sheet title={`Stop ${name.replace(/^Batch/, 'batch')}?`} onClose={onClose} footer={<><button type="button" className="au-btn au-pri" onClick={onStop}>Stop it</button><button type="button" className="au-btn" data-close="" data-focus="">Keep it going</button></>}>
        <p className="au-sub">{left ? `${count(left, 'application')} will not be sent. ` : ''}Applications already sent stay charged. Nothing else is. A stopped batch cannot go on later.</p>
    </Sheet>
)
