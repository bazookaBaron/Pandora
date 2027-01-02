// /subscription/success: back from the checkout. The bank's word may come a little later, so it asks again after 3 and 8 seconds.
import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { AUTOAPPLY_ENABLED } from '../../lib/sections'
import { useEntitlements } from '../../lib/useEntitlements'
import { Icon, Page } from '../kit'
import './Subscribed.css'

const NAME = { pro: 'Pro', max: 'Max' }

export default function Subscribed() {
    const { plan, refetch } = useEntitlements()
    useEffect(() => {
        refetch()
        const t1 = setTimeout(refetch, 3000)
        const t2 = setTimeout(refetch, 8000)
        return () => { clearTimeout(t1); clearTimeout(t2) }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    const name = NAME[plan]
    return (
        <Page name="paid" title="You're subscribed">
            <div className="pd" role="status">
                <h1>{name && <Icon name="check" />}{name ? `Your ${name} plan is active` : 'Payment received'}</h1>
                <p>{name ? 'You can change or cancel the plan on the Pricing page.' : 'Your plan is being activated. This can take a few seconds. Refresh if it hasn’t updated shortly.'}</p>
                <div><Link className="nui-btn" to="/optimizer">Check my resume</Link>{AUTOAPPLY_ENABLED && <Link className="nui-btn is-line" to="/autoapply">Open Auto Apply</Link>}<Link className="nui-btn is-text" to="/pricing">Manage subscription</Link></div>
            </div>
        </Page>
    )
}
