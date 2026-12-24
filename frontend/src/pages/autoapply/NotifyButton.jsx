import { Bell, BellRing } from 'lucide-react'
import { usePush } from '../../lib/usePush'
import { errorText } from '../../lib/errorText'

/** The phone alerts switch (web push). It flips at once; saving runs behind it. Hidden when push cannot work here.
 *  asRow: an <li> for a <ul className="sys-rows">, instead of a card of its own. */
export default function NotifyButton({ hideWhenOn = false, asRow = false }) {
    const { status, error, toggle } = usePush()
    if (status === 'unsupported' || status === 'unavailable' || (hideWhenOn && status === 'on')) return null
    const on = status === 'on'
    const Icon = on ? BellRing : Bell
    const Tag = asRow ? 'li' : 'div'
    return (
        <Tag className={`aa-notify${asRow ? ' is-row' : ''}${on ? ' is-on' : ''}`}>
            <button type="button" role="switch" aria-checked={on} className="aa-notify-btn" onClick={toggle} disabled={status === 'denied'}>
                <Icon size={20} aria-hidden="true" className="aa-notify-ico" />
                <span className="aa-notify-txt">
                    <strong>{on ? 'Notifications are on' : 'Turn on notifications'}</strong>
                    <span>{status === 'denied' ? 'Blocked. Allow notifications for this site in your browser settings.' : asRow ? 'For tests, interviews and offers' : 'Get an alert for every test, interview or offer'}</span>
                </span>
                <span className="aa-switch" aria-hidden="true"><span /></span>
            </button>
            {error && <p className="aa-notify-err" role="alert">{error.code === 'endpoint_owned' ? errorText(error) : `Could not change notifications: ${errorText(error)}`}</p>}
        </Tag>
    )
}
