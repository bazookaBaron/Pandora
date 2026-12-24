import { useState } from 'react'
import { Link } from 'react-router-dom'
import { BarChart3, CalendarCheck, CheckCircle2, History, Inbox, KeyRound, ListChecks, MailOpen, Plus, Radio, RotateCcw, Send, UserCog } from 'lucide-react'
import { ErrorState, LoadingState } from '../../components/shared/states'
import { HelpChip, PageHeader, Row, Sheet, StatusBanner } from '../../components/ui'
import { CTA, TERMS } from '../../lib/copy'
import { track, TRACK } from '../../lib/track'
import {
    useAutoApplyMe, useAutoApplyRealtime, useBatches, useInboxUnread, useInterviews, useNeedsYou, useSupply, useWallet,
} from '../../lib/useAutoApply'
import WalletTopUp from './WalletTopUp'
import { RestartButton } from './RestartBatch'
import { HowItWorks, TechOnlyBar } from './HowItWorks'
import NotifyButton from './NotifyButton'
import './wallet.css'
import { splitInterviews } from './InterviewsPanel'
import {
    AALayout, ACTIVE_BATCH, BatchStatusPill, PRICE_LINE, SETUP_ORDER, batchTone, fmtDate, matchShown, num,
    packTitle, readSetupStep, rupees, setupLinkFor,
} from './ui'

// ── Not bought yet: the sales screen ────────────────────────────────
const FAQ = [
    ['Do you apply with my resume?', 'Yes. We fill each form with your resume and your saved answers.'],
    ['What if a form asks something new?', 'We answer from your profile, or with our best guess. Every answer is under Your answers, and you can change it.'],
    ['What does it cost?', 'You only pay for applications we actually submit. Nothing is taken for jobs we skip.'],
    ['Can I stop a batch?', 'Yes. Pause or stop it any time. Money for applications we did not send stays in your wallet.'],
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
        ? { label: 'Start a batch', to: '/autoapply/buy', id: 'start_batch' }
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
function ActivePack({ b, onAddMoney }) {
    const used = b.credits_used ?? 0
    const total = b.credits_total ?? b.pack_size ?? 0
    const left = Math.max(0, total - used)
    const live = b.live
    const busy = live && (live.phase === 'applying' || live.phase === 'starting')
    const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0
    return (
        <section className={`aa-pack is-compact tone-${batchTone(b.status)}`} aria-label={packTitle(b)}>
            <div className="aa-pack-row">
                <h2 className="aa-pack-row-title">{packTitle(b)}</h2>
                <span className="aa-pack-row-num"><strong>{num(used)}/{num(total)}</strong></span>
                <span className="aa-pack-row-bar" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={used} aria-label={`${num(used)} of ${num(total)} applied`}>
                    <span style={{ width: `${pct}%` }} />
                </span>
                <Link to={`/autoapply/batches/${b.id}`} className="sys-tone-btn is-sm aa-tone" aria-label={`View ${packTitle(b)}`}>View</Link>
            </div>
            <div className="aa-pack-row-meta">
                <BatchStatusPill status={b.status} />
                <span>{num(left)} left</span>
                {b.status === 'waiting_funds' && <button type="button" className="aa-btn" onClick={onAddMoney}>Add money</button>}
            </div>
            {b.state?.can_restart && (
                <div className="aa-row" style={{ marginTop: 8 }}>
                    <span className="aa-muted">{b.state.label}{b.state.why ? `. ${b.state.why}` : ''}</span>
                    <RestartButton batch={b} />
                </div>
            )}
            {live?.message && (
                <p className="aa-pack-msg is-compact">
                    {busy ? <span className="aa-flow-dot" aria-hidden="true" /> : <Radio size={13} aria-hidden="true" />}
                    <span className="t-ellipsis">{live.message}</span>
                </p>
            )}
        </section>
    )
}

/** Top card: the balance and the two main actions. With too little money, "Add money" becomes the main one. */
function HomeHero({ wallet, onAdd, config }) {
    const bal = wallet.data?.balance_paise
    const held = wallet.data?.held_paise || 0
    const empty = bal != null && bal < (wallet.data?.min_start_paise ?? config?.wallet?.rate_paise?.product ?? 1800)
    const start = (
        <Link key="start" to="/autoapply/buy" className={`aa-home-btn${empty ? '' : ' is-main'}`} onClick={() => track(TRACK.CTA_CLICK, { id: 'start_batch', section: 'autoapply' })}>
            <Send size={18} aria-hidden="true" />Start a batch
        </Link>
    )
    const add = (
        <button key="add" type="button" className={`aa-home-btn${empty ? ' is-main' : ''}`} onClick={onAdd}>
            <Plus size={18} aria-hidden="true" />Add money
        </button>
    )
    return (
        <section className="aa-home-hero" aria-label="Wallet">
            <p className="aa-home-label">Wallet balance</p>
            <p className="aa-home-bal" aria-live="polite">{bal == null ? (wallet.isError ? '—' : <span className="aa-skel" aria-label="Loading balance" />) : rupees(bal)}</p>
            {held > 0 && <p className="aa-home-note">{rupees(held)} reserved for applications in progress</p>}
            <div className="aa-home-acts">{empty ? [add, start] : [start, add]}</div>
            <p className="aa-home-note">{PRICE_LINE(config)}</p>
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
        <section className="aa-pack is-compact tone-success" aria-label="Finished batch">
            <div className="aa-pack-row">
                <h2 className="aa-pack-row-title">{packTitle(b)}</h2>
                <span className="aa-pack-row-num"><strong>{num(b.credits_used)}/{num(b.credits_total)}</strong></span>
                <span className="aa-pack-row-bar" aria-hidden="true"><span style={{ width: `${b.credits_total ? Math.round((b.credits_used / b.credits_total) * 100) : 0}%` }} /></span>
                <Link to={`/autoapply/batches/${b.id}`} className="sys-tone-btn is-sm aa-tone">View</Link>
            </div>
            <div className="aa-pack-row-meta">
                <BatchStatusPill status={b.status} />
                <span>{num(r.remaining)} left unused, nothing charged for them</span>
            </div>
            {b.state?.why && <p className="aa-muted" style={{ margin: '6px 0' }}>{b.state.why}</p>}
            {b.state?.can_restart && <div className="aa-row" style={{ marginBottom: 8 }}><RestartButton batch={b} /></div>}
            <Link to={`/autoapply/buy?${q.toString()}`} className="sys-tone-btn is-block" style={{ '--tone': 'var(--pop)' }}>
                <RotateCcw size={15} aria-hidden="true" style={{ marginRight: 6 }} />Start again with remaining
            </Link>
        </section>
    )
}

function PastPacksSheet({ open, onClose, packs }) {
    return (
        <Sheet open={open} onClose={onClose} title="Past batches">
            {packs.length ? (
                <ul className="sys-rows">
                    {packs.map((b) => (
                        <li key={b.id}>
                            <Row title={packTitle(b)} sub={fmtDate(b.purchased_at || b.created_at, false)}
                                meta={`${num(b.credits_used ?? 0)} applied`} to={`/autoapply/batches/${b.id}`} />
                        </li>
                    ))}
                </ul>
            ) : <p className="aa-muted">No finished batches yet.</p>}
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
        banner = <StatusBanner tone="action" text={`Wallet empty. Add money to continue (${num(left)} application${left === 1 ? '' : 's'} left in this batch).`} action={{ label: 'Add money', onClick: onAdd }} />
    } else if (needCount > 0) {
        banner = <StatusBanner tone="action" text={`${num(needCount)} question${needCount === 1 ? ' needs' : 's need'} your answer`} action={{ label: CTA.answerNow, to: '/autoapply/needs-you' }} />
    } else if (waitingProfile) {
        banner = <StatusBanner tone="warn" text="Finish your profile to start applying" action={{ label: 'Finish', to: setupLinkFor(waitingProfile.waiting_detail?.missing) }} />
    }

    return (
        <>
            <div className="aa-home">
                <div className="aa-home-col">
                    {banner}
                    {active.map((b) => <ActivePack key={b.id} b={b} onAddMoney={onAdd} />)}
                    <HomeHero wallet={wallet} onAdd={onAdd} config={me.data?.config} />
                    {retrigger && <RetriggerCard b={retrigger} />}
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
                        <li><Row leading={<History size={20} />} title="Past batches" meta={past.length ? num(past.length) : undefined} onClick={() => setPastOpen(true)} /></li>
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
        ? (active.length ? `${num(active.length)} ${active.length === 1 ? 'batch is' : 'batches are'} running` : 'No batch running right now')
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
