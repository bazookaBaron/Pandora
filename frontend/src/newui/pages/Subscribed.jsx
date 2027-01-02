// After paying for a plan. The payment message can reach us a few seconds after the person does: ask again twice.
import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useEntitlements } from '../../lib/useEntitlements'
import { Page, State } from '../kit'

export default function Subscribed() {
    const { plan, refetch } = useEntitlements()
    useEffect(() => {
        void refetch()
        const a = setTimeout(refetch, 3000), b = setTimeout(refetch, 8000)
        return () => { clearTimeout(a); clearTimeout(b) }
    }, []) // eslint-disable-line react-hooks/exhaustive-deps
    const name = { pro: 'Pro', max: 'Max' }[plan]
    return (
        <Page name="auto" title="Your plan">
            <div role="status">
                <State title={name ? `Your ${name} plan is active` : 'Payment received'}>
                    {name ? 'Thanks for upgrading.' : 'Your plan is being activated. This can take a few seconds. Refresh if it hasn’t updated shortly.'}
                    <div><Link className="nui-btn" to="/optimizer">Optimize my resume</Link> <Link className="nui-btn is-line" to="/profile">Manage subscription</Link></div>
                </State>
            </div>
        </Page>
    )
}
