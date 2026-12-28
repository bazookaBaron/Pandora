import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { House, List, Plus, TrendingUp, User, Wallet } from 'lucide-react'
import { useAnswersNeededCount, useWallet } from '../../lib/useAutoApply'
import { rupees } from '../autoapply/ui'
import WalletTopUp from '../autoapply/WalletTopUp'
import { ratePaise } from './data'
import { TABS, activeTab } from './paths'
import { BackButton, Logo, OfflineNote, Progress, Top, useFullScreen } from './kit'

const ICON = { home: House, applications: List, wallet: Wallet, market: TrendingUp, me: User }

function Tabs({ web }) {
    const { pathname } = useLocation()
    const active = activeTab(pathname)
    const needs = useAnswersNeededCount()
    return (
        <nav className={web ? undefined : 'sys-bnav'} aria-label="Main">
            {TABS.map((t) => {
                const Icon = ICON[t.id]
                const on = t.id === active
                const n = t.id === 'applications' ? needs : 0
                const say = n > 0 && <span className="sys-sr">, {n} need you</span>
                if (web) return <Link key={t.id} to={t.to} aria-current={on ? 'page' : undefined}>{t.label}{n > 0 && <span className="vr-badge" aria-hidden="true">{n > 99 ? '99+' : n}</span>}{say}</Link>
                return (
                    <Link key={t.id} to={t.to} className={`sys-bnav-tab${on ? ' is-on' : ''}`} style={{ '--tone': 'var(--pop)' }} aria-current={on ? 'page' : undefined}>
                        <span className="sys-bnav-icon" aria-hidden="true"><Icon size={22} strokeWidth={on ? 2.4 : 2} />{n > 0 && <span className="sys-bnav-badge">{n > 99 ? '99+' : n}</span>}</span>
                        <span className="sys-bnav-label">{t.label}</span>{say}
                    </Link>
                )
            })}
        </nav>
    )
}

/** Balance (opens the history) and "Add money", top right. The same width while loading, so nothing jumps. */
function WalletChip({ w, onAdd }) {
    const rate = ratePaise({ wallet: w.data })
    const known = !!w.data
    const low = known && rate != null && w.data.balance_paise < rate
    const label = known ? `Wallet balance ${rupees(w.data.balance_paise)}${low ? ', too low for one application' : ''}. See history`
        : w.isError ? 'The wallet balance did not load. Open the wallet' : 'Wallet balance is loading. Open the wallet'
    return (
        <div className={`vr-wallet${low ? ' is-low' : ''}`}>
            <Link className="vr-wallet-sum vr-num" to="/apply/wallet" aria-label={label}>
                <Wallet size={16} aria-hidden="true" />
                {known ? <b>{rupees(w.data.balance_paise)}</b> : w.isError ? <b>₹ –</b> : <span className="vr-sk" />}
                {low && <small>Low</small>}
            </Link>
            <button type="button" className="vr-wallet-add" aria-label="Add money" title="Add money" onClick={onAdd}><Plus size={18} aria-hidden="true" /></button>
        </div>
    )
}

/** A tab of the app. `actions` sit before the wallet; `wallet={false}` on the wallet page, which has its own button. */
export function Page({ children, title, actions, wallet = true }) {
    const [adding, setAdding] = useState(false)
    const w = useWallet()
    const chip = wallet && <WalletChip w={w} onAdd={() => setAdding(true)} />
    return (
        <div className="vr vr-app">
            <div className="vr-web"><div className="vr-web-in"><Logo to="/apply" /><Tabs web />{chip}</div></div>
            <Top line left={title ? <h1 className="vr-top-h">{title}</h1> : <Logo to="/apply" />} right={<>{actions}{chip}</>} />
            <OfflineNote />
            <main className="vr-body is-wide">{children}</main>
            <Tabs />
            {wallet && <WalletTopUp open={adding} wallet={w.data} onClose={() => setAdding(false)} />}
        </div>
    )
}

/**
 * One step of a flow: back, a short title, one button. No tabs. On a wide screen the step is one bordered sheet;
 * `plain` = the page brings its own cards. `n` of `of` draws the progress line.
 */
export function FlowPage({ children, foot, mid, back = '/apply', right, plain, wide, n, of }) {
    useFullScreen()
    const body = <main className={`vr-body${plain ? ' is-plain' : ''}`}>{children}</main>
    return (
        <div className="vr vr-app is-flow">
            <Top back line left={back ? <BackButton to={back} /> : <Logo to="/apply" />} mid={mid ?? (of ? `Step ${n} of ${of}` : null)} right={right} />
            <OfflineNote />
            {plain ? body : (
                <div className={`vr-sheet${wide ? ' is-wide' : ''}`}>
                    {of > 0 && <Progress n={n} of={of} />}
                    {body}
                    {foot && <footer className="vr-foot">{foot}</footer>}
                </div>
            )}
        </div>
    )
}
