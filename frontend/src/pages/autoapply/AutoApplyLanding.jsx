import { AUTO_APPLY, applicationPricePaise } from '../../../config/tiers.js'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { BarChart3, CalendarCheck, CheckCircle2, ChevronRight, History, Inbox, KeyRound, ListChecks, MailOpen, Plus, UserCog } from 'lucide-react'
import { ErrorState, LoadingState } from '../../components/shared/states'
import { HelpChip, PageHeader, Row, Sheet, StatusBanner } from '../../components/ui'
import ForwardBanner from './ForwardBanner'
import { CTA, TERMS } from '../../lib/copy'
import { track, TRACK } from '../../lib/track'
import {
    useAutoApplyMe, useAutoApplyRealtime, useBatches, useInboxUnread, useInterviews, useNeedsYou, useSupply, useWallet,
} from '../../lib/useAutoApply'
import WalletTopUp from './WalletTopUp'
import { HowItWorks, TechOnlyBar } from './HowItWorks'
import NotifyButton from './NotifyButton'
import './wallet.css'
import { splitInterviews } from './InterviewsPanel'
import {
    AALayout, ACTIVE_BATCH, BatchStatusPill, PRICE_LINE, SETUP_ORDER, fmtDate, matchShown, num,
    packTitle, readSetupStep, rupees, setupLinkFor,
} from './ui'

// ── Not bought yet: the sales screen ────────────────────────────────
const FAQ = [
    ['Do you apply with my resume?', 'Yes. We fill each form with your resume and your saved answers.'],
    ['What if a form asks something new?', 'We answer from your profile, or with our best guess. Every answer is under Your answers, and you can change it.'],
    ['What does it cost?', `₹${applicationPricePaise() / 100} per application. You pay only when we submit. Nothing is taken for jobs we skip.`],
    ['Can I stop it?', 'Yes. Pause or stop it any time. Money for applications we did not send stays in your wallet.'],
]

// Live count from GET /supply (same broadening ladder as the buy page), the larger of the two pack kinds.
function MatchCount({ config }) {
    const wd = config?.window_days_default ?? 30
    const sv = useSupply('service', wd, 50)
    const pr = useSupply('product', wd, 50)
    const loading = sv.isLoading || pr.isLoading
    const failed = sv.isError && pr.isError
    const count = (sv.data?.count || 0) + (pr.data?.count || 0)
    if (failed) return null
    return (
        <section className="aa-hero" aria-label="Matching jobs" aria-busy={loading}>
            <p className="aa-hero-count" aria-live="polite">
                {loading ? <span className="aa-skel" aria-label="Counting matching jobs" /> : <strong>{matchShown(count, 50)}</strong>}
                <span>jobs match you</span>
                <HelpChip term="matchCount" />
            </p>
            <p className="aa-hero-sub">{PRICE_LINE(config)}</p>
        </section>
    )
}

function SalesScreen({ me, guide }) {
    const data = me.data || {}
    const saved = readSetupStep()
    const k = saved ? SETUP_ORDER.indexOf(saved) + 1 : 0
    const cta = data.onboarding_done
        ? { label: 'Start applying', to: '/autoapply/buy', id: 'start_batch' }
        : k > 1
            ? { label: `Continue setup (step ${k} of ${SETUP_ORDER.length})`, to: `/autoapply/account?step=${saved}`, id: 'continue_setup' }
            : { label: CTA.getStarted, to: '/autoapply/account', id: 'get_started' }
    return (
        <>
            <MatchCount config={data.config} />
            {guide}
            <NotifyButton />

            <section aria-labelledby="aa-faq-h" className="aa-block">
                <h2 id="aa-faq-h" className="aa-h">Questions</h2>
                <div className="aa-faq">
                    {FAQ.map(([q, a]) => (
                        <details key={q}>
                            <summary>{q}</summary>
                            <p>{a}</p>
                        </details>
                    ))}
                </div>
            </section>

            <div className="aa-sticky-cta">
                <Link to={cta.to} className="sys-tone-btn is-block" onClick={() => track(TRACK.CTA_CLICK, { id: cta.id, section: 'autoapply' })}>
                    {cta.label}
                </Link>
            </div>
        </>
    )
}

// ── After buying: the dashboard ─────────────────────────────────────
function ActivePack({ b }) {
    const used = b.credits_used ?? 0
    const total = b.credits_total ?? b.pack_size ?? 0
    return (
        <li>
            <Link to={`/autoapply/batches/${b.id}`} className="aa-batch-line" aria-label={`Run, ${num(used)} of ${num(total)} applied. View`}>
                <span className="aa-batch-name">Run</span>
                <span className="aa-batch-num">{num(used)}/{num(total)}</span>
                <BatchStatusPill status={b.status} />
                <ChevronRight size={16} aria-hidden="true" />
            </Link>
        </li>
    )
}

/** Top card: the balance and the two main actions. With too little money, "Add money" becomes the main one. */
function HomeHero({ wallet, onAdd, config }) {
    const bal = wallet.data?.balance_paise
    const empty = bal != null && bal < (wallet.data?.min_start_paise ?? config?.wallet?.rate_paise?.product ?? AUTO_APPLY.wallet.rate_paise.product)
    const start = (
        <Link to="/autoapply/buy" className={`aa-home-btn${empty ? '' : ' is-main'}`} onClick={() => track(TRACK.CTA_CLICK, { id: 'start_batch', section: 'autoapply' })}>
            Start applying
        </Link>
    )
    const add = (
        <button type="button" className={`aa-home-btn${empty ? ' is-main' : ''}`} onClick={onAdd} aria-label="Add money">
            <Plus size={16} aria-hidden="true" />Add
        </button>
    )
    return (
        <section className="aa-home-hero" aria-label="Wallet balance">
            <p className="aa-home-bal" aria-live="polite">{bal == null ? (wallet.isError ? '—' : <span className="aa-skel" aria-label="Loading balance" />) : rupees(bal)}</p>
            <div className="aa-home-acts">{add}{start}</div>
        </section>
    )
}

/** One key number. The whole cell opens its page. */
function HomeStat({ icon: Icon, label, value, to }) {
    return (
        <li>
            <Link to={to} className="aa-home-stat">
                <strong>{num(value)}</strong>
                <span><Icon size={14} aria-hidden="true" />{label}</span>
            </Link>
        </li>
    )
}

/** A titled group of rows. */
function HomeGroup({ id, title, children }) {
    return (
        <section aria-labelledby={id}>
            <h2 id={id} className="aa-home-h">{title}</h2>
            <ul className="sys-rows">{children}</ul>
        </section>
    )
}

/** A finished batch with credits left: remaining count + one tap to start again with a pre-filled batch. */
function RetriggerCard({ b }) {
    const r = b.retrigger
    const q = new URLSearchParams({ size: String(r.size), days: String(r.window_days), from: b.id })
    return (
        <li className="aa-batch-line">
            <Link to={`/autoapply/batches/${b.id}`} className="aa-batch-name" aria-label="View finished run">Run</Link>
            <span className="aa-batch-num">{num(b.credits_used)}/{num(b.credits_total)}</span>
            <BatchStatusPill status={b.status} />
            <Link to={`/autoapply/buy?${q.toString()}`} className="aa-batch-again" aria-label={`Start again with the remaining ${num(r.remaining)}`}>Restart</Link>
        </li>
    )
}

function PastPacksSheet({ open, onClose, packs }) {
    return (
        <Sheet open={open} onClose={onClose} title="Past runs">
            {packs.length ? (
                <ul className="sys-rows">
                    {packs.map((b) => (
                        <li key={b.id}>
                            <Row title={packTitle(b)} sub={fmtDate(b.purchased_at || b.created_at, false)}
                                meta={`${num(b.credits_used ?? 0)} applied`} to={`/autoapply/batches/${b.id}`} />
                        </li>
                    ))}
                </ul>
            ) : <p className="aa-muted">No finished runs yet.</p>}
        </Sheet>
    )
}

function Dashboard({ batches, needCount, me, wallet, onAdd, guide }) {
    const ivs = useInterviews()
    const unread = useInboxUnread()
    const [pastOpen, setPastOpen] = useState(false)
    const active = batches.filter((b) => ACTIVE_BATCH.includes(b.status))
    const past = batches.filter((b) => !ACTIVE_BATCH.includes(b.status))
    // "Your answers": the latest finished batch that sent applications
    const answersBatch = past.find((b) => Number(b.credits_used) > 0)
    const applied = batches.reduce((n, b) => n + (Number(b.credits_used) || 0), 0)
    const { upcoming } = splitInterviews(ivs.data?.interviews || [])
    const unreadCount = unread.data?.count || 0
    const waitingProfile = active.find((b) => b.status === 'waiting_profile')
    const waitingFunds = active.find((b) => b.status === 'waiting_funds')
    const retrigger = batches.find((b) => b.status === 'finished_partial' && b.retrigger)

    // one status line at most: answers first, then a blocked profile
    let banner = null
    if (waitingFunds) {
        const left = Math.max(0, (waitingFunds.credits_total ?? 0) - (waitingFunds.credits_used ?? 0))
        banner = <StatusBanner tone="action" text={`Wallet empty. Add money to continue (${num(left)} application${left === 1 ? '' : 's'} left in this run).`} action={{ label: 'Add money', onClick: onAdd }} />
    } else if (needCount > 0) {
        banner = <StatusBanner tone="action" text={`${num(needCount)} question${needCount === 1 ? ' needs' : 's need'} your answer`} action={{ label: CTA.answerNow, to: '/autoapply/needs-you' }} />
    } else if (waitingProfile) {
        banner = <StatusBanner tone="warn" text="Finish your profile to start applying" action={{ label: 'Finish', to: setupLinkFor(waitingProfile.waiting_detail?.missing) }} />
    }

    return (
        <>
            <div className="aa-home">
                <div className="aa-home-col">
                    {banner || <ForwardBanner />}
                    {(active.length > 0 || retrigger) && (
                        <ul className="sys-rows aa-batch-lines" aria-label="Runs">
                            {active.map((b) => <ActivePack key={b.id} b={b} />)}
                            {retrigger && <RetriggerCard b={retrigger} />}
                        </ul>
                    )}
                    <HomeHero wallet={wallet} onAdd={onAdd} config={me.data?.config} />
                    <ul className="aa-home-stats" aria-label="Key numbers">
                        <HomeStat icon={CheckCircle2} label={TERMS.applied.one} value={applied} to="/autoapply/account#stats" />
                        <HomeStat icon={MailOpen} label="New mail" value={unreadCount} to="/autoapply/inbox" />
                        <HomeStat icon={CalendarCheck} label="Interviews" value={upcoming.length} to="/autoapply/inbox?f=interview" />
                    </ul>
                    {guide}
                </div>
                <div className="aa-home-col">
                    <HomeGroup id="aa-g-updates" title="Updates">
                        <li><Row leading={<Inbox size={20} />} title={TERMS.inbox.one} sub="Replies, tests and interviews" meta={unreadCount ? `${unreadCount > 99 ? '99+' : unreadCount} new` : undefined} metaTone="attention" to="/autoapply/inbox" /></li>
                        <NotifyButton asRow />
                    </HomeGroup>
                    <HomeGroup id="aa-g-apps" title="Your applications">
                        <li><Row leading={<History size={20} />} title="Past runs" meta={past.length ? num(past.length) : undefined} onClick={() => setPastOpen(true)} /></li>
                        {answersBatch && <li><Row leading={<ListChecks size={20} />} title="Your answers" sub="See or change what we filled in" to={`/autoapply/batches/${answersBatch.id}/answers`} /></li>}
                        <li><Row leading={<BarChart3 size={20} />} title={TERMS.results.one} to="/autoapply/account#stats" /></li>
                    </HomeGroup>
                    <HomeGroup id="aa-g-account" title="Account">
                        <li><Row leading={<KeyRound size={20} />} title={TERMS.portalLogins.plural} sub="Log in to your profile on company sites" to="/autoapply/account#sites" /></li>
                        <li><Row leading={<UserCog size={20} />} title="Your setup" sub="Resume, details and job choices" to="/autoapply/account" /></li>
                    </HomeGroup>
                </div>
            </div>
            <PastPacksSheet open={pastOpen} onClose={() => setPastOpen(false)} packs={past} />
            {me.data?.is_admin && <p style={{ marginTop: 20 }}><Link to="/autoapply/admin/health" className="aa-faint">Health</Link></p>}
        </>
    )
}

export default function AutoApplyLanding() {
    const me = useAutoApplyMe()
    const live = useAutoApplyRealtime()
    const batchesQ = useBatches({ live })
    const wallet = useWallet()
    const [topup, setTopup] = useState(false)
    const batches = batchesQ.data?.batches || []
    const bought = batches.length > 0
    const needs = useNeedsYou({ enabled: bought })
    const needCount = bought ? ((needs.data?.unique_count ?? needs.data?.items?.length) || 0) : 0
    const loading = me.isLoading || batchesQ.isLoading
    const answersBatch = batches.find((b) => !ACTIVE_BATCH.includes(b.status) && Number(b.credits_used) > 0)
    const active = batches.filter((b) => ACTIVE_BATCH.includes(b.status))
    const subtitle = bought
        ? (active.length ? `${num(active.length)} ${active.length === 1 ? 'run is' : 'runs are'} running` : 'Nothing running right now')
        : undefined

    const guide = <HowItWorks startOpen={!bought} answersTo={answersBatch ? `/autoapply/batches/${answersBatch.id}/answers` : null} linked={bought} />

    return (
        <AALayout>
            <PageHeader
                section="autoapply"
                title="We apply for you"
                subtitle={subtitle}
                aside={<HelpChip term="pack" />}
            />
            <TechOnlyBar />
            {loading ? (
                <LoadingState label="Loading…" />
            ) : me.isError ? (
                <ErrorState compact err={me.error} onRetry={() => me.refetch()} />
            ) : batchesQ.isError ? (
                <ErrorState compact err={batchesQ.error} onRetry={() => batchesQ.refetch()} />
            ) : bought ? (
                <Dashboard batches={batches} needCount={needCount} me={me} wallet={wallet} onAdd={() => setTopup(true)} guide={guide} />
            ) : (
                <SalesScreen me={me} guide={guide} />
            )}
            <WalletTopUp open={topup} onClose={() => setTopup(false)} wallet={wallet.data} />
        </AALayout>
    )
}
