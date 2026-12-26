import { useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Check } from 'lucide-react'
import { TIERS } from '../../../config/tiers.js'
import { EVENTS, track } from '../../lib/analytics'
import { rupees, num } from '../autoapply/ui'
import { Btn, Failed, Heading, Logo, OfflineNote, Skeleton, Top, orList } from '../apply/kit'
import { COUNTRY, ageLabel, ratePaise, sameRate, useJobCount, useReady, useWallet } from '../apply/data'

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

export default function ChoicePage({ state }) {
    return state.experience === 'all' ? <AllRolesChoice row={state.row} /> : <TechChoice row={state.row} />
}

function useRate() {
    const { me } = useReady()
    const wallet = useWallet()
    const src = { me: me.data, wallet: wallet.data }
    const paise = ratePaise(src)
    return { paise, text: paise ? `${sameRate(src) ? '' : 'up to '}${rupees(paise)}` : null }
}

function TechChoice({ row }) {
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
                    <section className="vr-panel is-pro" aria-labelledby="c-pro">
                        <div>
                            <div className="vr-price"><h2 id="c-pro">Vloombox Pro</h2><div><b>{price}</b> <span>/ month</span></div></div>
                            <p className="vr-small">Everything to prepare for interviews.</p>
                        </div>
                        <ul className="vr-ticks">
                            {PRO.map(([t, sub]) => <li key={t}><Check size={16} strokeWidth={2.6} aria-hidden="true" /><span>{t}{sub && <small>{sub}</small>}</span></li>)}
                        </ul>
                        <div style={{ display: 'grid', gap: 8 }}>
                            <Btn onClick={() => go('pro', '/pricing')}>Get Pro for {price}</Btn>
                            <p className="vr-small" style={{ textAlign: 'center' }}>Renews monthly. Cancel any time.</p>
                        </div>
                    </section>
                    <section className="vr-panel is-plain" aria-labelledby="c-aa">
                        <div>
                            <div className="vr-price"><h2 id="c-aa">Only Auto Apply</h2>{rate.text && <div><b>{rate.text}</b> <span>per application</span></div>}</div>
                            <p className="vr-small">We apply to matching jobs for you. No subscription. You pay only for applications we submit.</p>
                        </div>
                        <Btn line onClick={() => go('autoapply', '/autoapply')}>Start with Auto Apply</Btn>
                    </section>
                </div>
                <p className="vr-small">Auto Apply costs {rate.text ? `${rate.text} per application` : 'the same'} with or without Pro. You can add either one later.</p>
                {row?.goal === 'both' && <p className="vr-small">You can use both from the same account.</p>}
            </main>
        </div>
    )
}

export function describe(row) {
    const where = row.cities?.length ? row.cities.length > 2 ? `${row.cities.slice(0, 2).join(', ')} and ${row.cities.length - 2} more` : orList(row.cities) : COUNTRY[row.country]
    const years = row.years === '0' ? 'entry level' : `${String(row.years).replace('-', '–')} years`
    const roles = row.roles.length > 2 ? `${row.roles[0]} and ${row.roles.length - 1} more roles` : orList(row.roles)
    return { where, line: `${roles} in ${where}, ${years}.` }
}

function AllRolesChoice({ row }) {
    const navigate = useNavigate()
    const rate = useRate()
    const { startPath } = useReady()
    const jobs = useJobCount(row)
    const d = describe(row)
    const go = (choice, to) => { track(EVENTS.ONBOARDING_CHOICE, { choice, experience: 'all', jobs: jobs.total ?? undefined }); navigate(to) }
    useEffect(() => { track(EVENTS.ONBOARDING_STEP_VIEWED, { step: 'choice', experience: 'all' }) }, [])
    const title = jobs.loading ? 'Looking for your jobs'
        : jobs.total === null ? 'Your profile is saved'
            : jobs.total === 0 ? 'No matching jobs right now'
                : `We found ${jobs.atLeast ? 'at least ' : ''}${num(jobs.total)} ${jobs.total === 1 ? 'job' : 'jobs'} for you`
    return (
        <div className="vr">
            <Top left={<Logo to="/apply" />} right={<button type="button" className="vr-tbtn is-end" onClick={() => go('later', '/apply')}>Later</button>} />
            <OfflineNote />
            <main className="vr-body">
                <div className="vr-head" aria-live="polite">
                    <Heading focusKey="choice">{title}</Heading>
                    <p className="vr-sub">{jobs.exact || jobs.loading ? d.line : `${row.roles.length > 2 ? 'Your roles' : orList(row.roles)} in ${COUNTRY[row.country]}.`}</p>
                </div>
                {jobs.loading ? <Skeleton rows={4} h={64} /> : jobs.sample.length > 0 ? (
                    <section className="vr-sec" aria-label="Some of these jobs">
                        <ul className="vr-list">
                            {jobs.sample.slice(0, 3).map((j, i) => (
                                <li key={i} className="vr-row">
                                    <span className="vr-row-t"><strong>{j.title}</strong><small>{[j.company, j.location].filter(Boolean).join(', ')}</small></span>
                                    {j.posted_at && <span className="vr-row-e">{ageLabel(j.posted_at)}</span>}
                                </li>
                            ))}
                        </ul>
                        <Link className="vr-link" to="/apply/new">See the job titles we search</Link>
                    </section>
                ) : jobs.total === null ? <Failed title="We could not count your jobs just now" err="You can continue. We search again when you start." onRetry={jobs.refetch} />
                    : jobs.total === 0 ? <p className="vr-sub">New jobs are added every day. Adding remote jobs or another role finds more. <Link to="/welcome/3">Change your roles</Link></p> : null}
                <section className="vr-sec">
                    <h2>We can apply to them for you</h2>
                    <p className="vr-sub">{rate.text ? `${rate.text} per application, paid` : 'You pay'} only after we submit it. If an application fails, you are not charged.</p>
                </section>
            </main>
            <footer className="vr-foot"><Btn onClick={() => go('autoapply', startPath)}>Start applying</Btn></footer>
        </div>
    )
}
