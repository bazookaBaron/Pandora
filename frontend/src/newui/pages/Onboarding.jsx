// Not built yet: the first questions after signing up, for everyone. Replace the inside; useWelcome() and lib/allRoles.js have the data. No bars here.
import { Page, State } from '../kit'
import { useWelcome } from '../onboarding'
import './Onboarding.css'

export default function Onboarding() {
    const { skip, skipping } = useWelcome()
    return <Page name="onboarding" title="Welcome" foot={false}><State title="Welcome to Vloombox"><div><button type="button" className="nui-btn" disabled={skipping} onClick={skip}>See jobs</button></div></State></Page>
}
