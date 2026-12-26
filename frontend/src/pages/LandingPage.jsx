import { Link } from 'react-router-dom'
import Navbar from '../components/Navbar'
import { useOnboarding } from '../lib/allRoles'
import { AUTOAPPLY_ENABLED } from '../lib/sections'
import { AUTO_APPLY } from '../../config/tiers.js'
import { rupees } from './autoapply/ui'
import { Btn, Squares } from './apply/kit'

/** "/" for signed-out visitors (StartPage sends signed-in users to their own start page). */
export default function LandingPage() {
    // the switch decides which roles we may promise and where the button leads; until it answers we promise the smaller set
    const allRoles = !!useOnboarding({ anonymous: true }).data?.enabled
    const rates = Object.values(AUTO_APPLY?.wallet?.rate_paise || {}).map(Number).filter((n) => n > 0)
    const price = rates.length ? `${new Set(rates).size > 1 ? 'Up to ' : ''}${rupees(Math.max(...rates))} for each application we submit.` : 'You pay only for applications we submit.'
    return (
        <>
            <Navbar />
            <div className="vr is-landing">
                <main className="vr-land">
                    <div className="vr-land-l">
                        <h1>We apply to jobs for you</h1>
                        <p>Upload your resume once. We find matching jobs on company career sites, fill in the forms and submit them. {price}</p>
                        <div className="vr-land-cta">
                            {AUTOAPPLY_ENABLED && <Btn to={allRoles ? '/welcome' : '/autoapply'}>Find my jobs</Btn>}
                            <Btn line={AUTOAPPLY_ENABLED} to="/prepare">Prepare for tech interviews</Btn>
                        </div>
                        <p className="vr-small">
                            {allRoles ? 'For software, sales, finance, marketing, HR, operations and more.' : 'For software, data, AI and other tech roles.'}{' '}
                            <Link to="/pricing">See pricing</Link>
                        </p>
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
        </>
    )
}
