import { Link } from 'react-router-dom'
import { X } from 'lucide-react'
import '../../pages/apply/allroles.css'

/** One line for accounts that were here before the new onboarding, or skipped it. Dismissed = not shown again. */
export default function WelcomePrompt({ resume, onDismiss }) {
    return (
        <aside className="vr-ask" aria-label="Set up your roles">
            <p>{resume ? 'Finish setting up your roles.' : 'Auto Apply now covers every kind of job.'}</p>
            <Link to="/welcome" onClick={onDismiss}>{resume ? 'Continue' : 'Choose your roles'}</Link>
            <button type="button" aria-label="Dismiss" onClick={onDismiss}><X size={18} aria-hidden="true" /></button>
        </aside>
    )
}
