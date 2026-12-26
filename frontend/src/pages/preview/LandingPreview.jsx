import { Link } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { AUTO_APPLY } from '../../../config/tiers.js'
import { rupees } from '../autoapply/ui'
import { AllRolesGate, Btn, Logo, Squares } from '../apply/kit'

/** The start page for signed-out visitors. Only at /preview/landing for now: "/" changes in a later phase. */
export function Landing() {
    const { user } = useAuth() || {}
    const rates = Object.values(AUTO_APPLY?.wallet?.rate_paise || {}).map(Number).filter((n) => n > 0)
    const price = rates.length ? `${new Set(rates).size > 1 ? 'Up to ' : ''}${rupees(Math.max(...rates))} for each application we submit.` : 'You pay only for applications we submit.'
    return (
        <div className="vr">
            <header className="vr-land-top"><Logo /><nav aria-label="Main"><Link to="/autoapply">Auto Apply</Link><Link to="/prepare">Interview prep</Link><Link to="/pricing">Pricing</Link></nav><Link to={user ? '/apply' : '/auth'}>{user ? 'Open app' : 'Sign in'}</Link></header>
            <main className="vr-land">
                <div className="vr-land-l">
                    <h1>We apply to jobs for you</h1>
                    <p>Upload your resume once. We find matching jobs on company career sites, fill in the forms and submit them. {price}</p>
                    <div className="vr-land-cta"><Btn to="/welcome">Find my jobs</Btn><Btn line to="/prepare">Prepare for tech interviews</Btn></div>
                    <p className="vr-small">For software, sales, finance, marketing, HR, operations and more.</p>
                </div>
                <section className="vr-sec" style={{ gap: 16 }} aria-label="Example of a batch">
                    <div className="vr-sec-h"><h2>18 of 25 applied</h2><span className="vr-small">Example batch</span></div>
                    <Squares applied={18} needs={2} doing={1} total={25} />
                    <ul className="vr-list has-top">
                        <li className="vr-row"><span className="vr-row-t"><strong>We submit the form</strong><small>You see the job, the time and the answers we used</small></span><span className="vr-row-e"><b className="is-green">Applied</b></span></li>
                        <li className="vr-row"><span className="vr-row-t"><strong>A form asks something new</strong><small>You answer once, we carry on</small></span><span className="vr-row-e"><b className="is-warm">Needs you</b>Not charged</span></li>
                        <li className="vr-row"><span className="vr-row-t"><strong>The job has closed</strong><small>We move to the next one</small></span><span className="vr-row-e"><b>Skipped</b>Not charged</span></li>
                    </ul>
                </section>
            </main>
        </div>
    )
}

export default function LandingPreview() {
    return <AllRolesGate anonymous><Landing /></AllRolesGate>
}
