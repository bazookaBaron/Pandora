import { applicationPricePaise } from '../../../config/tiers.js'
import { BellRing, ChevronDown, Code2, Inbox, KeyRound, Lightbulb, ListChecks, Send, Wallet } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useOnboarding } from '../../lib/allRoles'

/** One line on every visit: which jobs Auto Apply covers. Not shown to people who can already use it for every job. */
export function TechOnlyBar() {
    const { data } = useOnboarding()
    if (data?.enabled) return null
    return (
        <p className="aa-techbar" role="note">
            <Code2 size={16} aria-hidden="true" />
            <span><strong>Tech jobs only for now.</strong> We don't apply to other jobs yet.</span>
        </p>
    )
}

const steps = (answersTo) => [
    { icon: Wallet, title: 'Add money to your wallet', text: `₹${applicationPricePaise() / 100} per application. You pay only when we submit.`, to: '/autoapply/buy', cta: 'Add money' },
    { icon: Send, title: 'Start applying', text: 'We find jobs that match you and apply. You can close the app.' },
    { icon: Inbox, title: 'Check your inbox often', text: 'See the jobs we applied to and what companies reply.', to: '/autoapply/inbox', cta: 'Open inbox' },
    { icon: BellRing, title: 'Turn on notifications', text: 'Get an alert when a company sends a test, interview or offer.' },
    { icon: KeyRound, title: 'Log in to a company site', text: 'Use Job portal logins to open your profile there.', to: '/autoapply/account#sites', cta: 'See logins' },
    { icon: ListChecks, title: 'Check your answers', text: 'See how we filled the forms. Change anything that is wrong.', to: answersTo, cta: 'See answers' },
]

/** "How it works" dropdown. `linked`: the user has batches, so each step can link to its page. */
export function HowItWorks({ startOpen = false, linked = false, answersTo = null }) {
    return (
        <details className="aa-guide" open={startOpen || undefined}>
            <summary>
                <Lightbulb size={20} aria-hidden="true" />
                <span>How Auto Apply works</span>
                <ChevronDown size={20} aria-hidden="true" className="aa-guide-chev" />
            </summary>
            <ol>
                {steps(answersTo).map((s) => {
                    const Icon = s.icon
                    return (
                        <li key={s.title}>
                            <span className="aa-guide-ico" aria-hidden="true"><Icon size={16} /></span>
                            <div>
                                <strong>{s.title}</strong>
                                <p>{s.text}</p>
                            </div>
                            {linked && s.to && <Link to={s.to} className="aa-guide-link">{s.cta}</Link>}
                        </li>
                    )
                })}
            </ol>
        </details>
    )
}
