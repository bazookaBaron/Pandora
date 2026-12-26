import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check } from 'lucide-react'
import { TIERS } from '../../../config/tiers.js'
import { EVENTS, track } from '../../lib/analytics'
import { rupees } from '../autoapply/ui'
import { Btn, Heading, Logo, OfflineNote, Top } from '../apply/kit'
import { ratePaise, sameRate, useReady, useWallet } from '../apply/data'

// The size of the question bank (PLAN-all-roles.md, phase 1). Monthly limits come from config/tiers.js.
const L = TIERS.pro.limits
const PRO = [
    ['3,250 DSA questions', 'Filter by company'],
    ['141 system design questions', `${L.hld_practice_per_month} practice reviews a month`],
    ['33 low-level design problems', 'With class diagrams and code'],
    ['897 interview questions', 'By topic'],
    [`${L.referral_requests_per_month} referral requests a month`],
    [`${L.resume_optimizer_per_month} resume checks and ${L.ai_explanations_per_month} AI explanations a month`],
]

function useRate() {
    const { me } = useReady()
    const wallet = useWallet()
    const src = { me: me.data, wallet: wallet.data }
    const paise = ratePaise(src)
    return { paise, text: paise ? `${sameRate(src) ? '' : 'up to '}${rupees(paise)}` : null }
}

/** Tech accounts only: Pro or just Auto Apply. Everybody else goes straight to /apply. */
export default function ChoicePage({ state }) {
    const { row } = state
    const navigate = useNavigate()
    const rate = useRate()
    const go = (choice, to) => { track(EVENTS.ONBOARDING_CHOICE, { choice, experience: 'tech' }); navigate(to) }
    const price = rupees(TIERS.pro.price_inr.monthly)
    useEffect(() => { track(EVENTS.ONBOARDING_STEP_VIEWED, { step: 'choice', experience: 'tech' }) }, [])
    return (
        <div className="vr">
            <Top left={<Logo />} right={<button type="button" className="vr-tbtn is-end" onClick={() => go('later', '/')}>Later</button>} />
            <OfflineNote />
            <main className="vr-body is-choice">
                <div className="vr-head"><Heading focusKey="choice">How do you want to start?</Heading><p className="vr-sub">Your profile is saved.</p></div>
                <div className="vr-two">
                    <section className="vr-card is-pop is-pro" aria-labelledby="c-pro"><div className="vr-card-b">
                        <div>
                            <div className="vr-price"><h2 id="c-pro">Vloombox Pro</h2><div><b>{price}</b> <span>/ month</span></div></div>
                            <p className="vr-small">Everything to prepare for interviews.</p>
                        </div>
                        <ul className="vr-ticks">
                            {PRO.map(([t, sub]) => <li key={t}><Check size={16} strokeWidth={2.4} aria-hidden="true" /><span>{t}{sub && <small>{sub}</small>}</span></li>)}
                        </ul>
                        <div className="vr-bar">
                            <Btn onClick={() => go('pro', '/pricing')}>Get Pro for {price}</Btn>
                            <p className="vr-small">Renews monthly. Cancel any time.</p>
                        </div>
                    </div></section>
                    <section className="vr-card" aria-labelledby="c-aa"><div className="vr-card-b">
                        <div>
                            <div className="vr-price"><h2 id="c-aa">Only Auto Apply</h2>{rate.text && <div><b>{rate.text}</b> <span>per application</span></div>}</div>
                            <p className="vr-small">We apply to matching jobs for you. No subscription. You pay only for applications we submit.</p>
                        </div>
                        <Btn line onClick={() => go('autoapply', '/autoapply')}>Start with Auto Apply</Btn>
                    </div></section>
                </div>
                <p className="vr-small">Auto Apply costs {rate.text ? `${rate.text} per application` : 'the same'} with or without Pro. You can add either one later.</p>
                {row?.goal === 'both' && <p className="vr-small">You can use both from the same account.</p>}
            </main>
        </div>
    )
}
