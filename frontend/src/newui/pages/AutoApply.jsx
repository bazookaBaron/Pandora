// Auto Apply: what is being sent right now, what was sent, and the money. Pieces in pages/autoapply/.
// Real status only: nothing here invents progress. Codes that sites e-mail are read by the server; this page never asks for one.
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import {
    useAutoApplyMe, useAutoApplyRealtime, useBatch, useBatchAction, useBatches, useInboxUnread, useInterviews, useNeedsYou, useWallet,
} from '../../lib/useAutoApply'
import { useCart } from '../../lib/useCart'
import { openCart } from '../cart'
import { Icon, Page, Sheet, Sk, State } from '../kit'
import { count, rupees } from './jobs/format'
import { Sign, useMedia } from './autoapply/bits'
import Board from './autoapply/Board'
import { batchNames, endOf, headline, isActive, setup, sizeOf, upcoming } from './autoapply/data'
import FirstTime from './autoapply/FirstTime'
import History from './autoapply/History'
import Money from './autoapply/Money'
import { Alerts, Forward, Notice, StopSheet } from './autoapply/parts'
import Story from './autoapply/Story'
import { useRuns } from './autoapply/useRuns'
import './AutoApply.css'

const TopUp = lazy(() => import('./autoapply/TopUp'))
function Links({ me, batches }) {
    const unread = useInboxUnread().data?.count || 0
    const soon = upcoming(useInterviews().data?.interviews)
    const answers = batches.find((b) => !isActive(b) && Number(b.credits_used) > 0)
    const list = [
        ['/autoapply/inbox', 'Inbox', unread ? `${unread > 99 ? '99+' : unread} new` : ''], ['/autoapply/inbox?f=interview', 'Interviews', soon ? `${soon} coming up` : ''], ['/autoapply/account#stats', 'Results', ''],
        answers && [`/autoapply/batches/${answers.id}/answers`, 'Your answers', ''], ['/autoapply/account#sites', 'Company site logins', ''], ['/autoapply/answers', 'Saved answers', ''], me.is_admin && ['/autoapply/admin/health', 'Health', ''],
    ].filter(Boolean)
    return <nav className="au-links" aria-label="More of Auto Apply"><ul>{list.map(([to, t, n]) => <li key={to}><Link to={to}>{t}{n && <b className="num">{n}</b>}</Link></li>)}<Alerts /></ul></nav>
}

/** The one thing that needs the person, if any. */
function Status({ batches, me, needs, wallet, onAdd }) {
    const live = batches.filter(isActive)
    const broke = live.find((b) => b.status === 'waiting_funds')
    if (broke && wallet?.balance_paise >= wallet?.min_start_paise) return <Notice text="There is money in your wallet again. The batch goes on by itself shortly." />
    if (broke) return <Notice text={`There is not enough money in your wallet. The other ${count(Math.max(0, sizeOf(broke) - (broke.credits_used || 0)), 'application')} of this batch wait for it, then go on by themselves.`}><button type="button" className="au-btn" onClick={onAdd}>Add money</button></Notice>
    if (needs > 0) return <Notice text={`${count(needs, 'question')} from a form ${needs === 1 ? 'is' : 'are'} not in your profile.`}><Link className="au-btn" to="/autoapply/needs-you">Answer once</Link></Notice>
    const blocked = live.find((b) => b.status === 'waiting_profile')
    if (blocked) {
        const m = setup(me).missing[0] || me.readiness?.missing?.[0]
        return <Notice text={m?.label ? `Waiting for your details: ${m.label}.` : 'Waiting for your details.'}><Link className="au-btn" to={m?.fix || '/profile?next=auto'}>Finish set-up</Link></Notice>
    }
    if (!live.length && wallet && wallet.balance_paise < wallet.min_start_paise) return <Notice text={`Your wallet has ${rupees(wallet.balance_paise)}. Add money to start another batch.`}><button type="button" className="au-btn" onClick={onAdd}>Add money</button></Notice>
    return <Forward me={me} />
}

function NewBatch({ cart, onClose }) {
    return (
        <Sheet title="New batch" onClose={onClose}>
            <ul className="au-ways">
                {cart > 0 && <li><button type="button" data-focus="" onClick={() => { onClose(); openCart() }}><b>Start the {count(cart)} in your cart</b><small>Check the price, then start</small><Icon name="right" /></button></li>}
                <li><Link to="/jobs"><b>{cart > 0 ? 'Add more jobs' : 'Choose jobs yourself'}</b><small>Put them in your cart on the Jobs page</small><Icon name="right" /></Link></li>
                <li><Link to="/autoapply/buy"><b>Let Vloombox pick jobs</b><small>You check the job titles and set how many</small><Icon name="right" /></Link></li>
            </ul>
        </Sheet>
    )
}

function Main({ batches, me, wallet, cart, onAdd, live }) {
    const names = batchNames(batches)
    const [picked, setPicked] = useState(null)
    const [reach, setReach] = useState(3) // batches read for History
    const [open, setOpen] = useState(null) // { id, batch }
    const [stopping, setStopping] = useState(false)
    const side = useMedia('(min-width: 1100px)')
    const needs = useNeedsYou()
    const act = useBatchAction()
    const b = batches.find((x) => x.id === picked) || batches.find(isActive) || batches[0]
    const read = batches.filter((x, i) => i < reach || x === b)
    const poll = useBatch(b.id, { live }) // keeps the shown batch fresh
    const runs = useRuns(read)
    const run = runs.get(b.id)
    // the chosen jobs of a cart batch change together with its numbers
    const key = JSON.stringify([b.id, poll.data?.counts, poll.data?.batch?.status])
    const seen = useRef(key)
    const again = run.again
    useEffect(() => { if (seen.current !== key) { seen.current = key; again() } }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

    const done = read.flatMap((x) => { const v = runs.get(x.id).view; return v ? [...v.lanes.sent, ...v.lanes.not] : [] }).sort((x, y) => Date.parse(endOf(y) || 0) - Date.parse(endOf(x) || 0))
    const story = open && (() => { const v = runs.get(open.batch)?.view; return v && Object.values(v.lanes).flat().find((t) => t.id === open.id) })()
    const show = (t) => setOpen({ id: t.id, batch: t.batch })
    const shown = { ...b, ...(poll.data?.batch || {}), retrigger: b.retrigger }
    const onAction = (action) => (action === 'cancel' ? setStopping(true) : act.mutate({ id: b.id, action }, { onError: (e) => { if (e.code === 'insufficient_balance') onAdd(e.body?.error?.shortfall_paise) } }))
    const asked = needs.data?.unique_count ?? needs.data?.items?.length ?? 0
    const left = Math.max(0, sizeOf(shown) - (run.view?.n.sent || 0) - (run.view?.n.fill || 0))
    const said = headline(batches).text
    return (
        <div className={story && side ? 'au-beside' : undefined}>
            <Status batches={batches} me={me} needs={asked} wallet={wallet} onAdd={() => onAdd()} />
            {batches.length > 1 && (
                <label className="au-which"><span>Batch</span><select value={b.id} onChange={(e) => { setPicked(e.target.value); setOpen(null) }}>
                    {batches.map((x) => <option key={x.id} value={x.id}>{names.get(x.id).replace(/^Batch (of )?/, '')}, {x.credits_used || 0} of {sizeOf(x)} sent, {(x.state?.label || x.status).toLowerCase()}</option>)}
                </select></label>
            )}
            <Board key={b.id} b={shown} name={names.get(b.id)} view={run.view} error={run.error} onRetry={run.refetch} open={open?.id} onOpen={show} busy={act.isPending} onAction={onAction} />
            <Links me={me} batches={batches} />
            <History list={done} loading={read.some((x) => !runs.get(x.id).view && !runs.get(x.id).error)} failed={read.some((x) => !runs.get(x.id).view && runs.get(x.id).error)} onRetry={() => read.forEach((x) => { if (!runs.get(x.id).view) runs.get(x.id).refetch() })}
                more={reach < batches.length} onMore={() => setReach(reach + 3)} open={open?.id} onOpen={show} />
            <p className="vh" role="status">{said}</p>
            {story && <Story key={story.id} t={story} b={batches.find((x) => x.id === story.batch)} name={names.get(story.batch)} side={side} onClose={() => setOpen(null)} />}
            {stopping && <StopSheet name={names.get(b.id)} left={left} onClose={() => setStopping(false)} onStop={() => { setStopping(false); act.mutate({ id: b.id, action: 'cancel' }) }} />}
        </div>
    )
}

export default function AutoApply() {
    const { user } = useAuth()
    const meQ = useAutoApplyMe()
    const live = useAutoApplyRealtime()
    const batchesQ = useBatches({ live })
    const wallet = useWallet()
    const cart = useCart(!!user).data?.count || 0
    const [money, setMoney] = useState(false)
    const [topup, setTopup] = useState(null) // null | paise that are missing (0 = none)
    const [asking, setAsking] = useState(false)
    const me = meQ.data
    const batches = batchesQ.data?.batches
    const error = (!me && meQ.error) || (!batches && batchesQ.error)
    const ready = me && batches
    const first = ready && !batches.length
    const add = (short = 0) => { setMoney(false); setTopup(short || 0) }
    const head = ready && !first ? headline(batches) : null
    const idle = ready && !batches.some(isActive)

    return (
        <Page name="auto" title="Auto Apply">
            <div className="au-w">
                <header className="au-head">
                    <h1>{head ? <>{head.sign && <Sign s={head.sign} />}<span>{head.text}</span></> : first ? 'Set up Auto Apply' : 'Auto Apply'}</h1>
                    {first && <span className="au-sub num">{setup(me, wallet.data, cart).ready} of 4 ready</span>}
                    {ready && (!first || wallet.data?.balance_paise > 0) && <Money wallet={wallet} names={batchNames(batches)} open={money} setOpen={setMoney} onAdd={() => add()} />}
                    {head && <button type="button" className={`au-btn au-new${idle && !(wallet.data?.balance_paise < wallet.data?.min_start_paise) ? ' au-pri' : ''}`} aria-label="New batch" onClick={() => setAsking(true)}><Icon name="plus" /><span>New<i> batch</i></span></button>}
                </header>
                {ready && me.eligible === false && <Notice text="Starting a batch needs a Pro or Max plan."><Link className="au-btn" to="/pricing">See plans</Link></Notice>}
                {error ? error.code === 'not_enabled' || error.status === 404
                    ? <State title="Auto Apply is not open yet">You can still look for jobs and apply yourself.<div><Link className="nui-btn" to="/jobs">Open jobs</Link></div></State>
                    : <State title="Auto Apply did not load" error={error} onRetry={() => { meQ.refetch(); batchesQ.refetch() }} />
                    : !ready ? <div className="au-load" aria-busy="true"><Sk w="40%" h={16} /><Sk h={150} /><Sk w="30%" h={16} /><Sk h={44} /><Sk h={44} /><Sk h={44} /></div>
                        : first ? <><FirstTime me={me} wallet={wallet.data} cart={cart} onAdd={() => add()} /><Forward me={me} /><Links me={me} batches={batches} /></>
                            : <Main batches={batches} me={me} wallet={wallet.data} cart={cart} onAdd={add} live={live} />}
            </div>
            {asking && <NewBatch cart={cart} onClose={() => setAsking(false)} />}
            {topup !== null && <Suspense fallback={null}><TopUp onClose={() => setTopup(null)} shortfallPaise={topup} /></Suspense>}
        </Page>
    )
}
