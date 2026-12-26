import { Link, useLocation } from 'react-router-dom'
import { House, List, User, Wallet } from 'lucide-react'
import { useAnswersNeededCount, useWallet } from '../../lib/useAutoApply'
import { rupees } from '../autoapply/ui'
import { TABS, activeTab } from './paths'
import { BackButton, Logo, OfflineNote, Progress, Top, useFullScreen } from './kit'

const ICON = { home: House, applications: List, wallet: Wallet, me: User }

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

function Balance() {
    const w = useWallet()
    return w.data ? <Link className="vr-tbtn is-end vr-num" to="/apply/wallet" aria-label={`Wallet, ${rupees(w.data.balance_paise)}`}>{rupees(w.data.balance_paise)}</Link> : null
}

/** A tab of the app. */
export function Page({ children, title, right }) {
    return (
        <div className="vr vr-app">
            <div className="vr-web"><div className="vr-web-in"><Logo to="/apply" /><Tabs web /><Balance /></div></div>
            <Top line left={title ? <h1 className="vr-top-h">{title}</h1> : <Logo to="/apply" />} right={right || <Balance />} />
            <OfflineNote />
            <main className="vr-body is-wide">{children}</main>
            <Tabs />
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
